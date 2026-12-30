/*
 * 🏛 Memory palace — the library view (browser). Classic script (window.PalaceLibrary).
 * Cards for every palace with what is due, templates and worked examples to start from, search / sort / filter, the trash,
 * a backup reminder and a "continue where you left off" card, and the end of a palace's life: retire it (it stops asking for reviews)
 * or reuse its route for new material. Palaces change only through the store or app.update().
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, P = root.SNEPalace, L = root.SNEPalaceLearn, ST = root.SNEPalaceStore, K = root.SNEPalaceCoach;
  var h = D.h, clear = D.clear;

  var SORTS = [
    { id: 'recent', label: 'Recently saved' }, { id: 'name', label: 'Name (A to Z)' }, { id: 'due', label: 'Most due' },
    { id: 'created', label: 'Newest first' }, { id: 'size', label: 'Most stations' }
  ];
  var FILTERS = [{ id: 'all', label: 'All' }, { id: 'due', label: 'Due now' }, { id: 'starred', label: '★ Starred' }, { id: 'retired', label: '💤 Retired' }, { id: 'trash', label: '🗑 Trash' }];
  var BACKUP_DAYS = 30, SNOOZE_DAYS = 14;

  function pick(list, id) { for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } } return list[0]; }

  // ── pure helpers ────────────────────────────────────────────────────────────────────────────────
  /** Filter and sort index records. now = ms. */
  function arrange(recs, o, now) {
    var q = String(o.q || '').toLowerCase().trim();
    var out = recs.filter(function (r) {
      if (o.filter === 'trash') { if (!r.deletedAt) { return false; } }
      else if (r.deletedAt) { return false; }
      if (o.filter === 'due' && !ST.dueCount(r, now)) { return false; }
      if (o.filter === 'starred' && !r.starred) { return false; }
      if (o.filter === 'retired' && r.status !== 'retired') { return false; }
      if (q && (String(r.title || '') + ' ' + String(r.topic || '')).toLowerCase().indexOf(q) < 0) { return false; }
      return true;
    });
    var cmp = {
      recent: function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); },
      name: function (a, b) { return String(a.title || '').localeCompare(String(b.title || '')); },
      due: function (a, b) { return ST.dueCount(b, now) - ST.dueCount(a, now) || ((ST.nextDue(a, now) || 1e15) - (ST.nextDue(b, now) || 1e15)); },
      created: function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); },
      size: function (a, b) { return (b.stations || 0) - (a.stations || 0); }
    }[o.sort] || function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); };
    out.sort(function (a, b) { return (a.status === 'retired' ? 1 : 0) - (b.status === 'retired' ? 1 : 0) || (b.starred ? 1 : 0) - (a.starred ? 1 : 0) || cmp(a, b); });
    if (o.filter === 'trash') { out.sort(function (a, b) { return (b.deletedAt || 0) - (a.deletedAt || 0); }); }
    return out;
  }
  /** Should the "back up your palaces" nudge show? */
  function backupDue(recs, prefs, now) {
    var live = recs.filter(function (r) { return !r.deletedAt; });
    var stations = live.reduce(function (n, r) { return n + (r.stations || 0); }, 0);
    if (live.length < 1 || stations < 15) { return false; }
    if (prefs.backupSnooze && now < prefs.backupSnooze) { return false; }
    return !prefs.lastBackupAt || now - prefs.lastBackupAt > BACKUP_DAYS * 864e5;
  }
  function learnedPct(rec) { return rec.withItems ? Math.round((rec.seen || 0) / rec.withItems * 100) : 0; }

  // ── store helpers for palaces that are not open ──────────────────────────────────────────────────
  /** Apply fn(palace) → palace to a palace by id: the open one through the app (undo, autosave), any other through the store. */
  function editById(app, id, fn, label) {
    var cur = app.palace();
    if (cur && cur.id === id) { app.update(fn(cur), { label: label }); return Promise.resolve(true); }
    return app.store().get(id).then(function (rec) {
      if (!rec) { return false; }
      var next = fn(P.normalize(rec.palace, { notes: [] }));
      if (next === rec.palace) { return true; }
      return app.store().save(next, { rev: rec.rev }).then(function (res) { if (res.ok) { app.updateRec(res.rec); } return !!res.ok; });
    });
  }
  function duplicate(app, id) {
    return app.store().get(id).then(function (rec) {
      if (!rec) { return null; }
      var copy = P.clone(P.normalize(rec.palace, { notes: [] }), { title: rec.title + ' (copy)' });
      return app.store().save(copy, {}).then(function (res) { if (res.ok) { app.updateRec(res.rec); app.toast('Duplicated. The copy starts with a fresh review schedule.', 'success'); } return copy.id; });
    });
  }

  // ── the end of a palace's life: retire it, bring it back, or give its route to new material ───────────────────────────
  /** Retire (on = true) or bring back a palace. A retired palace stays, can be walked and exported, but asks for no reviews. */
  function setRetired(app, id, on) {
    return editById(app, id, function (p) { return on ? P.retire(p) : P.unretire(p); }, on ? 'Retire palace' : 'Bring palace back').then(function (ok) {
      app.refreshList();
      if (ok) { app.toast(on ? 'Retired. It stays in your library but no longer asks for reviews.' : 'Back in use. Anything that came due while it was retired shows up as due.', 'success'); }
      return ok;
    });
  }
  /**
   * "Reuse the route": the places stay, the items and the review schedule go, so old and new pictures never fight each other.
   * Warns when material is still being learned, and offers a retired archive copy. Resolves to true when the route was reused.
   * opts.open === false keeps the current view (the builder calls it from inside).
   */
  function reuse(app, id, opts) {
    opts = opts || {};
    var open = app.palace();
    // the open palace is read from memory: it may hold changes the autosave has not written yet
    return (open && open.id === id ? Promise.resolve({ palace: open }) : app.store().get(id)).then(function (rec) {
      if (!rec) { return false; }
      var p = P.normalize(rec.palace, { notes: [] }), advice = K ? K.reuseAdvice(p, app.now()) : { safe: true, items: P.stats(p).items, headline: '', tips: [] };
      var topic = h('input', { type: 'text', class: 'sne-input', id: 'pal-reuse-topic', placeholder: 'What will this route hold now? e.g. Chemistry exam', 'aria-label': 'New topic' });
      var title = h('input', { type: 'text', class: 'sne-input', id: 'pal-reuse-title', value: p.title, 'aria-label': 'Palace name' });
      var keep = h('input', { type: 'checkbox', id: 'pal-reuse-keep', checked: advice.items > 0 });
      var sure = h('input', { type: 'checkbox', id: 'pal-reuse-sure' });
      var rows = [
        h('p', { text: 'The places stay: stations, photos, the floor plan and your practice history. The items and their review schedule are cleared, so pictures of the old material cannot get mixed up with the new ones.' }),
        h('div', { class: advice.safe ? 'pal-ok' : 'pal-callout', role: 'status', text: advice.headline }),
        h('div', { class: 'pal-grid2' }, [h('div', { class: 'pal-field' }, [h('label', { for: 'pal-reuse-topic', text: 'New topic' }), topic]), h('div', { class: 'pal-field' }, [h('label', { for: 'pal-reuse-title', text: 'Name' }), title])])
      ];
      if (advice.items > 0) {
        rows.push(h('label', { class: 'pal-row' }, [keep, h('span', { text: 'Keep a retired copy of the current palace as an archive (recommended)' })]));
        if (!advice.safe) { rows.push(h('label', { class: 'pal-row' }, [sure, h('span', { text: 'I understand that material I am still learning will be cleared from this route' })])); }
      }
      if (advice.tips && advice.tips.length) { rows.push(h('ul', { class: 'pal-small pal-muted' }, advice.tips.map(function (t) { return h('li', { text: t }); }))); }
      var d = D.dialog({ title: 'Reuse \u201c' + p.title + '\u201d for new material', body: h('div', {}, rows), size: 'lg', actions: [
        { label: 'Cancel', value: null },
        { label: 'Clear items and reuse', variant: 'danger', value: 'reuse', onClick: function () {
          if (!advice.safe && advice.items > 0 && !sure.checked) { app.toast('Tick the box to confirm, or keep an archive copy first.', 'warning'); return false; }
        } }] });
      return d.result.then(function (v) {
        if (v !== 'reuse') { return false; }
        var chain = Promise.resolve();
        if (keep.checked && advice.items > 0) {
          chain = chain.then(function () {
            var copy = P.retire(P.clone(p, { title: p.title + ' (archive)', keepProgress: true, keepStatus: true }));
            return app.store().save(copy, {}).then(function (res) { if (res.ok) { app.updateRec(res.rec); } });
          });
        }
        return chain.then(function () { return app.store().addVersion(id, p, { label: 'Before reusing the route', reason: 'reuse' }); })
          .then(function () { return editById(app, id, function (cur) { return P.reuse(cur, { topic: topic.value.trim() || '', title: title.value }); }, 'Reuse route'); })
          .then(function (ok) {
            app.refreshList();
            if (ok) {
              app.toast('The route is free' + (topic.value.trim() ? ' for \u201c' + topic.value.trim() + '\u201d' : '') + '. Add the new items and give each a picture that is clearly different from the old ones.', 'success');
              if (opts.open !== false) { app.open(id, { view: 'build' }); }
            }
            return !!ok;
          });
      });
    });
  }

  // ── new palace ──────────────────────────────────────────────────────────────────────────────────
  /** The "New palace" dialog: choose a template, name it, say what it is for. */
  function newDialog(app, o) {
    o = o || {};
    var tpls = P.templates();
    var chosen = o.template && tpls.some(function (t) { return t.id === o.template; }) ? o.template : (tpls[0] ? tpls[0].id : '');
    var title = h('input', { type: 'text', class: 'sne-input', value: o.title || '', placeholder: 'e.g. My flat, Exam 2027, ITIL 4', 'aria-label': 'Palace name' });
    var topic = h('input', { type: 'text', class: 'sne-input', value: o.topic || '', placeholder: 'What will you memorise here? (optional)', 'aria-label': 'What it is for' });
    var grid = h('div', { class: 'pal-starters', role: 'radiogroup', 'aria-label': 'Start from' });
    function drawTpls() {
      clear(grid);
      tpls.forEach(function (t) {
        var on = t.id === chosen;
        var b = h('button', { type: 'button', class: 'pal-start', role: 'radio', 'aria-checked': on ? 'true' : 'false', style: on ? { borderColor: 'var(--sne-accent)', background: 'var(--sne-accent-soft)' } : null }, [
          h('span', { class: 'pal-ico', text: t.icon }), h('b', { text: t.title }), h('span', { text: t.blurb }), h('span', { class: 'pal-muted', text: t.stations + (t.stations === 1 ? ' station' : ' stations') })]);
        b.addEventListener('click', function () { chosen = t.id; var ph = t.title; if (!title.value) { title.placeholder = ph; } drawTpls(); });
        grid.appendChild(b);
      });
    }
    drawTpls();
    var body = h('div', {}, [h('div', { class: 'pal-grid2' }, [h('div', { class: 'pal-field' }, [h('label', { text: 'Name' }), title]), h('div', { class: 'pal-field' }, [h('label', { text: 'What is it for?' }), topic])]),
      h('p', { class: 'pal-lab', text: 'Start from' }), grid, h('p', { class: 'pal-hint pal-muted pal-small', text: 'Use a place you know really well. You can rename, add and move everything afterwards.' })]);
    var d = D.dialog({ title: 'New memory palace', body: body, size: 'lg', actions: [{ label: 'Cancel', value: null }, { label: 'Create palace', variant: 'primary', value: 'create' }] });
    return d.result.then(function (v) {
      if (v !== 'create') { return null; }
      var tpl = pick(tpls, chosen);
      var palace = P.create({ template: tpl ? tpl.id : '', title: title.value.trim() || '', topic: topic.value.trim() });
      return app.create(palace, { view: 'build', startAdd: true }).then(function () { return palace; });
    });
  }
  function useExample(app, ex) {
    var palace = P.example(ex.id);
    if (!palace) { app.toast('That example could not be loaded.', 'warning'); return Promise.resolve(null); }
    return app.create(palace, { view: 'build' }).then(function () { app.toast('Added “' + palace.title + '”. Open the stations to see how the images are written.', 'success'); return palace; });
  }

  // ── view ────────────────────────────────────────────────────────────────────────────────────────
  function tile(label, value, kind, onClick) {
    var t = h(onClick ? 'button' : 'div', { class: 'pal-tile', type: onClick ? 'button' : null, 'data-kind': kind || null, style: onClick ? { textAlign: 'left', font: 'inherit', cursor: 'pointer' } : null }, [h('b', { text: String(value) }), h('span', { text: label })]);
    if (onClick) { t.addEventListener('click', onClick); }
    return t;
  }
  function cardOf(app, rec, ctx) {
    var now = app.now(), due = ST.dueCount(rec, now), fresh = ST.newCount(rec), current = app.palace() && app.palace().id === rec.id;
    var retired = rec.status === 'retired';
    var meth = P.methodOf(rec.method);
    var title = h('h3', {}, [h('button', { type: 'button', text: rec.title, title: 'Open ' + rec.title, 'aria-label': 'Open ' + rec.title })]);
    title.firstChild.addEventListener('click', function () { if (rec.deletedAt) { return; } app.open(rec.id, { view: 'build' }); });
    var meta = h('div', { class: 'pal-meta' }, [h('span', { class: 'pal-chip', text: meth.icon + ' ' + meth.label }),
      h('span', { class: 'pal-chip', text: D.plural(rec.stations || 0, 'station') }), h('span', { class: 'pal-chip', text: D.plural(rec.items || 0, 'item') })]);
    if (rec.photos) { meta.appendChild(h('span', { class: 'pal-chip', text: '📷 ' + rec.photos })); }
    if (retired) { meta.appendChild(h('span', { class: 'pal-chip', 'data-kind': 'retired', text: '💤 Retired' })); }
    if (rec.uses) { meta.appendChild(h('span', { class: 'pal-chip', title: 'This route has carried ' + D.plural(rec.uses, 'earlier topic'), text: '♻ ' + D.plural(rec.uses, 'earlier use') })); }
    if (due) { meta.appendChild(h('span', { class: 'pal-chip', 'data-kind': 'due', text: due + ' due' })); }
    if (fresh) { meta.appendChild(h('span', { class: 'pal-chip', 'data-kind': 'info', text: fresh + ' new' })); }
    var pct = learnedPct(rec);
    var meter = h('div', { class: 'pal-meter', 'aria-label': pct + '% of the stations with items have been practised', role: 'img', style: { '--v': String(pct) } }, [h('i')]);
    var when = rec.lastSession ? 'Practised ' + D.rel(Date.parse(rec.lastSession), now) : 'Not practised yet';
    var nd = ST.nextDue(rec, now);
    var foot = h('div', { class: 'pal-small pal-muted', text: rec.deletedAt ? 'In the trash since ' + D.fmtDate(rec.deletedAt) : (retired ? 'Retired ' + (rec.retiredAt ? D.rel(Date.parse(rec.retiredAt), now) : '') + ' · no reviews' : when + (!due && nd ? ' · next review ' + D.rel(nd, now) : '')) });
    var actions = h('div', { class: 'pal-actions' });
    if (rec.deletedAt) {
      actions.appendChild(D.btn('Restore', { size: 'sm', variant: 'primary', onClick: function () { app.store().restore(rec.id).then(function () { app.refreshList(); app.toast('Restored.', 'success'); }); } }));
      actions.appendChild(D.btn('Delete forever', { size: 'sm', variant: 'danger', onClick: function () {
        app.confirm('Delete “' + rec.title + '” and all its saved versions for good? This cannot be undone.', { okLabel: 'Delete forever', danger: true }).then(function (ok) { if (ok) { app.store().remove(rec.id).then(function () { app.refreshList(); }); } }); } }));
    } else if (retired) {
      actions.appendChild(D.btn('Open', { size: 'sm', variant: 'primary', onClick: function () { app.open(rec.id, { view: 'build' }); } }));
      actions.appendChild(D.btn('🚶 Walk', { size: 'sm', onClick: function () { app.open(rec.id, { view: 'walk' }); } }));
      actions.appendChild(D.btn('♻ Reuse', { size: 'sm', title: 'Give the route to new material', onClick: function () { reuse(app, rec.id); } }));
      var more2 = D.btn('⋯', { size: 'sm', variant: 'ghost', ariaLabel: 'More actions for ' + rec.title, title: 'More actions' });
      more2.addEventListener('click', function () { moreMenu(app, rec, more2, ctx); });
      actions.appendChild(more2);
    } else {
      actions.appendChild(D.btn('Open', { size: 'sm', variant: 'primary', onClick: function () { app.open(rec.id, { view: 'build' }); } }));
      actions.appendChild(D.btn('🚶 Walk', { size: 'sm', onClick: function () { app.open(rec.id, { view: 'walk' }); } }));
      actions.appendChild(D.btn(due ? '🧠 Review ' + due : '🧠 Review', { size: 'sm', variant: due ? 'primary' : 'secondary', onClick: function () { app.open(rec.id, { view: 'review' }); } }));
      var more = D.btn('⋯', { size: 'sm', variant: 'ghost', ariaLabel: 'More actions for ' + rec.title, title: 'More actions' });
      more.addEventListener('click', function () { moreMenu(app, rec, more, ctx); });
      actions.appendChild(more);
    }
    var star = null;
    if (!rec.deletedAt) {
      star = D.btn(rec.starred ? '★' : '☆', { size: 'sm', variant: 'ghost', className: 'pal-star', pressed: !!rec.starred, ariaLabel: (rec.starred ? 'Unstar ' : 'Star ') + rec.title, title: rec.starred ? 'Starred' : 'Star it' });
      star.addEventListener('click', function () { app.store().star(rec.id, !rec.starred).then(function () { app.refreshList(); }); });
    }
    return h('article', { class: 'pal-pcard', 'data-current': current ? 'true' : null, 'data-retired': retired ? 'true' : null, 'data-id': rec.id }, [star, title, rec.topic ? h('div', { class: 'pal-small pal-muted', text: rec.topic }) : null, meta, rec.withItems ? meter : null, foot, actions]);
  }
  function moreMenu(app, rec, anchor, ctx) {
    var items = [
      { label: 'Rename…', onSelect: function () { D.ask({ title: 'Rename palace', label: 'Name', value: rec.title, okLabel: 'Rename' }).then(function (v) { if (v && v.trim()) { editById(app, rec.id, function (p) { return P.updateMeta(p, { title: v }); }, 'Rename palace').then(function () { app.refreshList(); }); } }); } },
      { label: 'Duplicate', onSelect: function () { duplicate(app, rec.id).then(function () { ctx.redraw(); }); } },
      rec.status === 'retired'
        ? { label: '↩ Bring back', hint: 'Start the reviews again', onSelect: function () { setRetired(app, rec.id, false); } }
        : { label: '💤 Retire', hint: 'I know this by heart', onSelect: function () { setRetired(app, rec.id, true); } },
      { label: '♻ Reuse the route…', hint: 'For new material', onSelect: function () { reuse(app, rec.id); } },
      { label: 'Export as JSON', onSelect: function () { if (root.PalaceShare) { root.PalaceShare.exportOne(app, rec.id, 'json'); } } },
      { label: 'Export as Markdown', onSelect: function () { if (root.PalaceShare) { root.PalaceShare.exportOne(app, rec.id, 'md'); } } },
      { separator: true },
      { label: 'Move to trash', danger: true, onSelect: function () {
        var isCur = app.palace() && app.palace().id === rec.id;
        (isCur ? app.closePalace() : Promise.resolve()).then(function () { return app.store().trash(rec.id); }).then(function () {
          app.refreshList();
          if (root.SNEUI && root.SNEUI.toast) { root.SNEUI.toast('Moved to the trash for 30 days.', { action: { label: 'Undo', onClick: function () { app.store().restore(rec.id).then(function () { app.refreshList(); }); } } }); }
        }); } }
    ];
    if (root.SNEUI && root.SNEUI.menu) { root.SNEUI.menu(anchor, items, { label: 'Palace actions' }); }
  }
  function continueCard(app, recs) {
    var id = app.pref('lastPalace', ''), rec = null;
    recs.forEach(function (r) { if (r.id === id && !r.deletedAt && r.status !== 'retired') { rec = r; } });
    if (!rec) { return null; }
    var now = app.now(), due = ST.dueCount(rec, now);
    return h('div', { class: 'pal-card pal-row', style: { borderColor: 'var(--sne-accent-border)', background: 'var(--sne-accent-soft)' } }, [
      h('div', { class: 'pal-grow' }, [h('b', { text: 'Pick up where you left off' }), h('div', { class: 'pal-small pal-muted', text: rec.title + ' — ' + (due ? D.plural(due, 'station') + ' due for review' : (rec.lastSession ? 'practised ' + D.rel(Date.parse(rec.lastSession), now) : 'not practised yet')) })]),
      D.btn(due ? '🧠 Review ' + due : '🚶 Walk it', { variant: 'primary', onClick: function () { app.open(rec.id, { view: due ? 'review' : 'walk' }); } }),
      D.btn('Open', { onClick: function () { app.open(rec.id, { view: 'build' }); } })]);
  }
  function backupBanner(app, recs, redraw) {
    var prefs = ST.prefs.get();
    if (!backupDue(recs, prefs, app.now())) { return null; }
    return h('div', { class: 'pal-banner-item', style: { marginBottom: 'var(--sne-space-3)' } }, [h('span', { text: 'Your palaces only live in this browser. Make a backup file now and then (Share → Back up everything).' }),
      D.btn('Back up now', { size: 'sm', variant: 'primary', onClick: function () { if (root.PalaceShare) { root.PalaceShare.exportAll(app).then(redraw); } } }),
      D.btn('Remind me later', { size: 'sm', onClick: function () { app.setPref({ backupSnooze: app.now() + SNOOZE_DAYS * 864e5 }); redraw(); } })]);
  }

  function render(host, app, opts) {
    opts = opts || {};
    var view = { q: '', sort: app.pref('libSort', 'recent'), filter: 'all' };
    var wrap = h('div', { class: 'pal-lib' });
    host.appendChild(wrap);
    var gridHost = h('div'), starters = null;

    function drawCards() {
      clear(gridHost);
      var recs = app.recs(), shown = arrange(recs, view, app.now());
      if (!shown.length) {
        var none = view.filter === 'trash' ? 'The trash is empty.' : (view.q || view.filter !== 'all' ? 'No palace matches.' : 'No palaces yet.');
        gridHost.appendChild(h('div', { class: 'pal-empty' }, [h('h2', { class: 'pal-h', text: none }),
          view.filter === 'all' && !view.q ? h('p', { text: 'Start from a template below, add a worked example, or let the AI build a first palace from your list.' }) : null]));
        return;
      }
      if (view.filter === 'trash') {
        gridHost.appendChild(h('div', { class: 'pal-row', style: { marginBottom: 'var(--sne-space-3)' } }, [h('span', { class: 'pal-muted', text: 'Items in the trash are deleted after 30 days.' }),
          D.btn('Empty the trash', { size: 'sm', variant: 'danger', onClick: function () { app.confirm('Delete everything in the trash for good?', { okLabel: 'Empty the trash', danger: true }).then(function (ok) { if (ok) { Promise.all(shown.map(function (r) { return app.store().remove(r.id); })).then(function () { app.refreshList(); }); } }); } })]));
      }
      var grid = h('div', { class: 'pal-cards' });
      shown.forEach(function (r) { grid.appendChild(cardOf(app, r, { redraw: draw })); });
      gridHost.appendChild(grid);
    }
    function drawStarters(open) {
      var tpls = P.templates(), exs = P.examples();
      var det = h('details', { class: 'pal-card', open: open }, [h('summary', { class: 'pal-h2', text: 'Start something new', style: { cursor: 'pointer' } })]);
      det.appendChild(h('p', { class: 'pal-muted pal-small', text: 'Places that work: your home, your commute, your workplace, your body. Use a place you could walk blindfolded.' }));
      var g = h('div', { class: 'pal-starters' });
      tpls.forEach(function (t) {
        var b = h('button', { type: 'button', class: 'pal-start' }, [h('span', { class: 'pal-ico', text: t.icon }), h('b', { text: t.title }), h('span', { text: t.blurb }), h('span', { class: 'pal-muted', text: D.plural(t.stations, 'station') })]);
        b.addEventListener('click', function () { newDialog(app, { template: t.id }); });
        g.appendChild(b);
      });
      det.appendChild(g);
      if (exs.length) {
        det.appendChild(h('h3', { class: 'pal-h2', text: 'Worked examples', style: { marginTop: 'var(--sne-space-4)' } }));
        det.appendChild(h('p', { class: 'pal-muted pal-small', text: 'Finished palaces that show what a good image looks like. They are copies: change them freely.' }));
        var g2 = h('div', { class: 'pal-starters' });
        exs.forEach(function (ex) {
          var b = h('button', { type: 'button', class: 'pal-start' }, [h('span', { class: 'pal-ico', text: ex.icon }), h('b', { text: ex.title }), h('span', { text: ex.blurb }), h('span', { class: 'pal-muted', text: D.plural(ex.stations, 'station') + ' · ' + D.plural(ex.items, 'item') })]);
          b.addEventListener('click', function () { useExample(app, ex); });
          g2.appendChild(b);
        });
        det.appendChild(g2);
      }
      return det;
    }
    function draw() {
      clear(wrap);
      var recs = app.recs(), live = recs.filter(function (r) { return !r.deletedAt; }), now = app.now();
      var sum = ST.summary(recs, now), st = L.streak({ days: sum.days }, now);
      wrap.appendChild(h('div', { class: 'pal-row', style: { marginBottom: 'var(--sne-space-3)' } }, [
        h('div', { class: 'pal-grow' }, [h('h1', { class: 'pal-h', text: 'Your memory palaces' }), h('div', { class: 'pal-muted', text: 'Put what you want to remember in a place you know, and walk it.' })]),
        D.btn('＋ New palace', { variant: 'primary', id: 'pal-new', onClick: function () { newDialog(app); } }),
        D.btn('✨ Build with AI', { id: 'pal-ai-build', onClick: function () { if (root.PalaceAI) { root.PalaceAI.openBuild(app, {}); } } }),
        D.btn('⇅ Import', { id: 'pal-import', onClick: function () { app.pickFile(); } })]));
      var bb = backupBanner(app, recs, draw);
      if (bb) { wrap.appendChild(bb); }
      var cc = continueCard(app, recs);
      if (cc) { wrap.appendChild(cc); }
      if (live.length) {
        wrap.appendChild(h('div', { class: 'pal-tiles', style: { marginTop: 'var(--sne-space-3)' } }, [
          tile('palaces', sum.palaces), tile('stations', sum.stations), tile('items', sum.items),
          tile('due now', sum.due, sum.due ? 'due' : null, sum.due ? function () { view.filter = 'due'; draw(); } : null), tile('new to learn', sum.fresh),
          tile(st.current === 1 ? 'day streak' : 'days streak', st.current), tile('next review', sum.nextDue ? D.rel(sum.nextDue, now) : '—')].concat(sum.retired ? [tile('retired', sum.retired, null, function () { view.filter = 'retired'; draw(); })] : [])));
      }
      var search = h('input', { type: 'search', class: 'sne-input', value: view.q, placeholder: 'Search palaces', 'aria-label': 'Search palaces', id: 'pal-search' });
      search.addEventListener('input', D.debounce(function () { view.q = search.value; drawCards(); }, 120));
      var sort = h('select', { class: 'sne-input', 'aria-label': 'Sort palaces', id: 'pal-sort' }, SORTS.map(function (s) { return h('option', { value: s.id, text: s.label, selected: s.id === view.sort }); }));
      sort.addEventListener('change', function () { view.sort = sort.value; app.setPref({ libSort: view.sort }); drawCards(); });
      var seg = h('div', { class: 'pal-row', role: 'group', 'aria-label': 'Filter palaces' }, FILTERS.map(function (f) {
        var trashN = recs.filter(function (r) { return r.deletedAt; }).length;
        var retiredN = recs.filter(function (r) { return !r.deletedAt && r.status === 'retired'; }).length;
        if (f.id === 'trash' && !trashN && view.filter !== 'trash') { return null; }
        if (f.id === 'retired' && !retiredN && view.filter !== 'retired') { return null; }
        var b = D.btn(f.label + (f.id === 'due' && sum.due ? ' ' + sum.due : ''), { size: 'sm', variant: view.filter === f.id ? 'primary' : 'secondary', pressed: view.filter === f.id });
        b.addEventListener('click', function () { view.filter = f.id; draw(); });
        return b;
      }));
      if (recs.length) { wrap.appendChild(h('div', { class: 'pal-toolbar', style: { marginTop: 'var(--sne-space-3)' } }, [search, sort, seg])); }
      gridHost = h('div');
      wrap.appendChild(gridHost);
      drawCards();
      starters = drawStarters(!live.length);
      wrap.appendChild(h('div', { style: { marginTop: 'var(--sne-space-4)' } }, [starters]));
    }
    draw();
    var off = app.onChange(function (ev) { if (ev.kind === 'list' || ev.kind === 'open') { var ae = document.activeElement, was = ae && ae.id === 'pal-search'; draw(); if (was) { var s = D.$('pal-search'); if (s) { s.focus(); } } } });
    if (opts.newTopic) { newDialog(app, { topic: opts.newTopic }); }
    return { destroy: off };
  }

  root.PalaceLibrary = { render: render, arrange: arrange, backupDue: backupDue, learnedPct: learnedPct, newDialog: newDialog, editById: editById, duplicate: duplicate, useExample: useExample, setRetired: setRetired, reuse: reuse, SORTS: SORTS, FILTERS: FILTERS };
  if (typeof module === 'object' && module.exports) { module.exports = root.PalaceLibrary; }
}(typeof self !== 'undefined' ? self : this));
