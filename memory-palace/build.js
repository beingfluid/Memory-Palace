/*
 * 🏛 Memory palace — the editor (browser). Classic script (window.PalaceBuild), also module.exports for the pure helpers.
 * Left: the route as a tree (rooms and stations). Right: what is selected (palace, room or station) with the tabs Edit, Map, Check,
 * Plan and Versions. Every change is a pure function of SNEPalace applied through edit() — one undo step, autosaved by app.js.
 * Typing never redraws the field you are typing in: a text edit only refreshes the tree and the heading a moment later.
 * Text goes in with textContent only (never HTML strings). Own code.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.PalaceBuild = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  function mod(name, file) {
    var g = root || {};
    if (g[name]) { return g[name]; }
    if (typeof require === 'function') { try { return require(file); } catch (e) { return null; } }
    return null;
  }
  var D = mod('PalaceDom', './dom.js'), P = mod('SNEPalace', '../shared/memory-palace-core.js'), L = mod('SNEPalaceLearn', '../shared/memory-palace-learn.js'),
    C = mod('SNEPalaceCoach', '../shared/memory-palace-coach.js'), T = mod('PalaceBuildTools', './build-tools.js');
  var h = D.h, clear = D.clear;

  var TABS = [
    { id: 'edit', label: 'Edit', hint: 'Names, pictures and items' },
    { id: 'map', label: 'Map', hint: 'See the route and move stations' },
    { id: 'check', label: 'Check', hint: 'What to improve, from the rules of the method' },
    { id: 'plan', label: 'Plan', hint: 'Capacity, quick add and the Major system' },
    { id: 'versions', label: 'Versions', hint: 'Saved copies, undo and redo' }
  ];
  var LAST = Object.create(null); // palace id → {sel, tab}: where you were when you left the editor
  var seq = 0;

  // ── pure helpers (tested without a page) ─────────────────────────────────────────────────────────
  function validTab(id) { for (var i = 0; i < TABS.length; i++) { if (TABS[i].id === id) { return id; } } return ''; }
  function isGenericName(name) { return /^(?:Station|Zone|Room) \d+$/.test(String(name || '').trim()); }
  function stationLabel(s, n) { return s.name && s.name.trim() ? s.name : 'Station ' + n; }
  function zoneLabel(z, i) { return z.name && z.name.trim() ? z.name : 'Room ' + (i + 1); }

  /** The tree as flat rows: the palace, its rooms, and the stations of every room that is not folded (closed = {zoneId: true}). */
  function treeRows(p, now, closed) {
    var fold = closed || {}, retired = p.status === 'retired', every = p.settings.markEvery, max = p.settings.maxPerStation, rows = [], n = 0;
    rows.push({ type: 'palace', id: p.id, level: 1, label: p.title, retired: retired });
    p.zones.forEach(function (z, zi) {
      var shown = !fold[z.id], filled = 0;
      z.stations.forEach(function (s) { if (s.items.length) { filled++; } });
      rows.push({ type: 'zone', id: z.id, level: 2, label: zoneLabel(z, zi), color: z.color, count: z.stations.length, filled: filled, expanded: shown, index: zi + 1 });
      z.stations.forEach(function (s) {
        n++;
        if (!shown) { return; }
        rows.push({ type: 'station', id: s.id, zoneId: z.id, level: 3, label: stationLabel(s, n), number: n, items: s.items.length, over: s.items.length > max,
          empty: !s.items.length, due: !retired && s.items.length > 0 && L.state(s.srs, now) === 'due', marker: every > 0 && n % every === 0, photo: !!s.photo });
      });
    });
    return rows;
  }
  /** An id the editor can show: the palace itself, a room or a station (an item id stands for its station). '' when there is none. */
  function selectable(p, id) {
    if (!p || !id) { return ''; }
    if (id === p.id) { return id; }
    var hit = P.find(p, id);
    if (!hit) { return ''; }
    return hit.type === 'item' ? hit.station.id : id;
  }
  /** Where a fresh editor starts: the first empty station (so building continues), else the first station, else the first room. */
  function firstSelection(p) {
    var rt = P.route(p), i;
    for (i = 0; i < rt.length; i++) { if (!rt[i].station.items.length) { return rt[i].station.id; } }
    if (rt.length) { return rt[0].station.id; }
    if (p.zones.length) { return p.zones[0].id; }
    return p.id;
  }
  /** The row `delta` steps from `id` (stops at both ends). */
  function neighbour(rows, id, delta) {
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].id === id) { return rows[Math.max(0, Math.min(rows.length - 1, i + delta))].id; }
    }
    return rows.length ? rows[0].id : '';
  }
  /** The station before / after this one on the whole route (across rooms). '' at the ends. */
  function stationNeighbour(p, id, delta) {
    var rt = P.route(p);
    for (var i = 0; i < rt.length; i++) {
      if (rt[i].station.id === id) { return rt[i + delta] ? rt[i + delta].station.id : ''; }
    }
    return '';
  }
  /** What to select once `id` is deleted (in the palace as it is BEFORE the deletion): the next station, else the previous one, else the room. */
  function afterRemoval(p, id) {
    var hit = P.find(p, id);
    if (!hit) { return p.id; }
    if (hit.type === 'zone') {
      var z = p.zones[hit.zoneIndex + 1] || p.zones[hit.zoneIndex - 1];
      return z ? z.id : p.id;
    }
    var rt = P.route(p), at = -1, i;
    for (i = 0; i < rt.length; i++) { if (rt[i].station.id === (hit.station && hit.station.id)) { at = i; break; } }
    var other = at < 0 ? null : (rt[at + 1] || rt[at - 1]);
    return other ? other.station.id : hit.zone.id;
  }
  /**
   * Where a dragged station lands: dropped on a station row (before or after it) or on a room row (the start of that room).
   * → {zoneId, index} for SNEPalace.moveStation, or null when nothing would change.
   */
  function dropTarget(p, dragId, overId, after) {
    var drag = P.find(p, dragId), over = P.find(p, overId);
    if (!drag || drag.type !== 'station' || !over || over.type === 'item' || dragId === overId) { return null; }
    if (over.type === 'zone') { return over.zone.id === drag.zone.id && drag.stationIndex === 0 ? null : { zoneId: over.zone.id, index: 0 }; }
    var idx = over.stationIndex + (after ? 1 : 0);
    if (over.zone.id === drag.zone.id && drag.stationIndex < idx) { idx -= 1; }
    if (over.zone.id === drag.zone.id && idx === drag.stationIndex) { return null; }
    return { zoneId: over.zone.id, index: idx };
  }
  /**
   * A station holds more items than the palace allows: the extra ones move, in order, to new stations right after it (so the order of
   * the material along the route stays the same). → {palace, moved, created, left}
   */
  function spillItems(p, stationId) {
    var out = { palace: p, moved: 0, created: 0, left: 0 }, hit = P.find(p, stationId);
    if (!hit || hit.type !== 'station') { return out; }
    var max = Math.max(1, p.settings.maxPerStation), extra = hit.station.items.slice(max), q = p, at = hit.stationIndex + 1, zid = hit.zone.id;
    for (var i = 0; i < extra.length; i += max) {
      var before = q, sid = P.uid('s');
      q = P.addStation(q, zid, { id: sid, name: '' }, at);
      if (q === before) { break; }
      out.created++;
      at++;
      var chunk = extra.slice(i, i + max);
      for (var k = 0; k < chunk.length; k++) {
        var moved = P.moveItem(q, chunk[k].id, { stationId: sid });
        if (moved === q) { break; }
        q = moved;
        out.moved++;
      }
    }
    out.left = extra.length - out.moved;
    out.palace = q;
    return out;
  }
  /** Review progress starts again for every station and the practice statistics are cleared (the items stay). */
  function clearProgress(p) {
    var q = p;
    P.route(p).forEach(function (r) { if (r.station.srs && (r.station.srs.reps || r.station.srs.due)) { q = P.updateStation(q, r.station.id, { srs: P.newSrs() }); } });
    var fresh = P.normStats(null);
    if (JSON.stringify(q.stats) === JSON.stringify(fresh)) { return q; }
    return Object.assign({}, q, { stats: fresh });
  }
  function headingOf(p, id) {
    if (id === p.id) { return { type: 'palace', title: p.title, crumb: 'Palace settings', number: 0 }; }
    var hit = P.find(p, id);
    if (!hit || hit.type === 'item') { return { type: '', title: '', crumb: '', number: 0 }; }
    if (hit.type === 'zone') { return { type: 'zone', title: zoneLabel(hit.zone, hit.zoneIndex), crumb: p.title + ' › Room ' + (hit.zoneIndex + 1) + ' of ' + p.zones.length, number: 0 }; }
    var n = P.numberOf(p, id), total = P.route(p).length;
    return { type: 'station', title: n + '. ' + stationLabel(hit.station, n), crumb: p.title + ' › ' + zoneLabel(hit.zone, hit.zoneIndex) + ' › Station ' + n + ' of ' + total, number: n };
  }
  var STATE_TEXT = { empty: 'Nothing stored here yet', 'new': 'New — not reviewed yet', learning: 'Learning', due: 'Due for review', young: 'Young', mature: 'Mature' };
  var STATE_KIND = { empty: '', 'new': 'info', learning: 'warn', due: 'due', young: 'good', mature: 'good' };
  /** The review state of a station for the chip in the editor. */
  function reviewInfo(station, now, retired) {
    if (!station.items.length) { return { state: 'empty', kind: '', label: STATE_TEXT.empty, due: 0, reps: 0, lapses: 0 }; }
    var st = L.state(station.srs, now), srs = station.srs || {}, due = srs.due ? Date.parse(srs.due) : 0;
    return { state: st, kind: retired ? 'retired' : STATE_KIND[st], label: retired ? 'Retired — no reviews' : STATE_TEXT[st], due: isFinite(due) ? due : 0, reps: srs.reps || 0, lapses: srs.lapses || 0 };
  }
  /** How full a station is: 1–2 items are best, 3 the most that stays clear, the palace's own limit is `max`, the hard limit `hard`. */
  function itemLimit(p, station) {
    var n = station.items.length;
    return { count: n, max: p.settings.maxPerStation, hard: P.LIMITS.itemsPerStation, over: n > p.settings.maxPerStation, full: n >= P.LIMITS.itemsPerStation };
  }
  /** Advice on the size of a room: 5–10 stations are the easiest to hold in mind. */
  function zoneAdvice(n) {
    if (!n) { return { kind: 'info', text: 'No stations yet. Add the first spots you would pass in this room.' }; }
    if (n < 5) { return { kind: 'info', text: 'A short room. 5–10 stations is the easiest size to hold in mind.' }; }
    if (n <= 10) { return { kind: 'good', text: 'A good size: 5–10 stations.' }; }
    return { kind: 'warn', text: 'A long room. Rooms of 5–10 stations are easier to picture; split it in two.' };
  }
  /** What deleting a room or a station takes with it (the page asks first when it holds items or review progress). */
  function removalInfo(p, id) {
    var hit = P.find(p, id), out = { type: '', name: '', stations: 0, items: 0, reviewed: 0, confirm: false };
    if (!hit || (hit.type !== 'zone' && hit.type !== 'station')) { return out; }
    var list = hit.type === 'zone' ? hit.zone.stations : [hit.station];
    out.type = hit.type;
    out.name = hit.type === 'zone' ? zoneLabel(hit.zone, hit.zoneIndex) : stationLabel(hit.station, P.numberOf(p, id));
    out.stations = list.length;
    list.forEach(function (s) { out.items += s.items.length; if (s.srs && s.srs.reps) { out.reviewed++; } });
    out.confirm = out.items > 0 || out.reviewed > 0 || (hit.type === 'zone' && out.stations > 1);
    return out;
  }
  function removalText(info) {
    var bits = [];
    if (info.type === 'zone') { bits.push(D.plural(info.stations, 'station')); }
    if (info.items) { bits.push(D.plural(info.items, 'item')); }
    if (info.reviewed) { bits.push('review progress'); }
    return 'Delete the ' + (info.type === 'zone' ? 'room' : 'station') + ' \u201c' + info.name + '\u201d' + (bits.length ? ' with ' + bits.join(' and ') : '') + '? You can undo this right afterwards.';
  }

  // ── small DOM helpers ────────────────────────────────────────────────────────────────────────────
  function lab(label, control, hint) {
    seq += 1;
    var id = 'pal-f' + seq, hid = id + '-h';
    control.setAttribute('id', id);
    if (hint) { control.setAttribute('aria-describedby', hid); }
    return h('div', { class: 'pal-field' }, [h('label', { 'for': id, text: label }), control, hint ? h('span', { class: 'pal-hint', id: hid, text: hint }) : null]);
  }
  /** A text box or text area; `focus` is the key the editor uses to put the cursor back after a redraw. */
  function box(o) {
    var c = o.multiline ? h('textarea', { class: 'sne-input', rows: o.rows || 3 }) : h('input', { type: 'text', class: 'sne-input' });
    c.value = o.value == null ? '' : String(o.value);
    c.setAttribute('autocomplete', 'off');
    if (o.placeholder) { c.setAttribute('placeholder', o.placeholder); }
    if (o.focus) { c.setAttribute('data-focus', o.focus); }
    if (o.label) { c.setAttribute('aria-label', o.label); }
    if (o.spellcheck === false) { c.setAttribute('spellcheck', 'false'); }
    if (o.onInput) { c.addEventListener('input', function () { o.onInput(c.value); }); }
    if (o.onChange) { c.addEventListener('change', function () { o.onChange(c.value); }); }
    return c;
  }
  function card(title, kids, hint) {
    return h('section', { class: 'pal-card' }, [title ? h('h3', { class: 'pal-h2', text: title }) : null, hint ? h('p', { class: 'pal-muted pal-small', text: hint }) : null].concat(kids || []));
  }
  function chip(text, kind, title) { return h('span', { class: 'pal-chip', 'data-kind': kind || null, title: title || null, text: text }); }
  function meterEl(score, label) {
    var v = Math.max(0, Math.min(100, Math.round(score)));
    return h('div', { class: 'pal-meter', role: 'img', 'aria-label': label || v + '%', 'data-level': C.levelOf(v), style: { '--v': String(v) } }, [h('i')]);
  }
  /** The tree row an event came from (a row, or something inside one). */
  function rowOf(top, t) {
    while (t && t !== top) {
      if (t.getAttribute && t.getAttribute('role') === 'treeitem') { return t; }
      t = t.parentNode;
    }
    return null;
  }
  function isTyping(t) {
    var tag = t && t.tagName ? String(t.tagName).toLowerCase() : '';
    return tag === 'input' || tag === 'textarea' || tag === 'select' || !!(t && t.isContentEditable);
  }

  var LEVEL_TEXT = { empty: 'No picture yet', weak: 'Weak picture', ok: 'Okay picture', good: 'Good picture', great: 'Great picture' };
  /** The coach under one item: how strong the picture is, what is good, what to add, and three starting points when it is empty or weak. */
  function fillCoach(host, item, station, starters, onPick) {
    clear(host);
    if (!item.text && !item.detail && !item.image) { return; }
    var res = C.checkItem(item, station), tips = res.tips.concat(res.itemTips || []);
    if (res.level === 'empty') {
      if (res.tips[0]) { host.appendChild(h('div', { class: 'pal-muted', text: res.tips[0] })); }
      if ((res.itemTips || []).length) { host.appendChild(h('ul', null, res.itemTips.map(function (t) { return h('li', { text: t }); }))); }
    } else {
      var label = (LEVEL_TEXT[res.level] || res.level) + ', ' + res.score + ' of 100';
      host.appendChild(h('div', { class: 'pal-row' }, [h('div', { class: 'pal-grow' }, [meterEl(res.score, label)]), h('span', { class: 'pal-small', text: label })]));
      (res.good || []).forEach(function (g) { host.appendChild(h('div', { class: 'pal-good', text: '✓ ' + g })); });
      if (tips.length) { host.appendChild(h('ul', null, tips.map(function (t) { return h('li', { text: t }); }))); }
    }
    if ((res.level === 'empty' || res.level === 'weak') && starters && starters.length) {
      host.appendChild(h('div', { class: 'pal-small pal-muted', text: 'Need a start? Pick one and make it your own:' }));
      host.appendChild(h('div', { class: 'pal-starts' }, starters.map(function (s) {
        var b = h('button', { type: 'button', text: s, title: 'Use this as the starting point' });
        b.addEventListener('click', function () { onPick(s); });
        return b;
      })));
    }
  }

  // ── the editor page ──────────────────────────────────────────────────────────────────────────────
  function render(host, app, opts) {
    opts = opts || {};
    var doc = root.document, p0 = app.palace(), memo = LAST[p0.id] || {};
    var V = { sel: '', tab: 'edit', keep: false, focus: '', closed: {}, touched: {}, dead: false, dragId: '' };
    V.sel = selectable(p0, opts.select) || selectable(p0, memo.sel) || firstSelection(p0);
    V.tab = validTab(opts.tab) || validTab(memo.tab) || 'edit';
    var tool = null, off = null, undoBtn = null, redoBtn = null;

    var treeBar = h('div', { class: 'pal-tree-head' });
    var treeEl = h('div', { class: 'pal-tree', role: 'tree', 'aria-label': 'Route: rooms and stations' });
    var headEl = h('div', { class: 'pal-insp-head' });
    var tabsEl = h('div', { class: 'sne-tabs pal-subtabs', role: 'tablist', 'aria-label': 'Editor sections' });
    var bodyEl = h('div', { class: 'pal-insp-body', role: 'tabpanel' });
    host.appendChild(h('div', { class: 'pal-build' }, [
      h('aside', { class: 'pal-card pal-side', 'aria-label': 'The route' }, [treeBar, treeEl]),
      h('section', { class: 'pal-insp', 'aria-label': 'Editor' }, [headEl, tabsEl, bodyEl])
    ]));

    function pal() { return app.palace(); }
    function remember() { var p = pal(); if (p) { LAST[p.id] = { sel: V.sel, tab: V.tab }; } }
    function destroyTool() { if (tool && tool.destroy) { try { tool.destroy(); } catch (e) { /* a tool that fails to close must not stop the editor */ } } tool = null; }

    /** The one way to change the palace: a pure function from the old palace to the new one, applied as one undo step. */
    function edit(fn, label, o) {
      o = o || {};
      var before = pal();
      if (!before || V.dead) { return before; }
      var next = fn(before);
      if (!next || next === before) { return before; }
      V.keep = !!o.keep;
      try { app.update(next, { label: label || 'Edit', coalesce: o.coalesce, version: o.version, structural: !!o.structural, source: 'build' }); }
      finally { V.keep = false; }
      return pal();
    }
    function undoToast(text) {
      if (root.SNEUI && root.SNEUI.toast) { root.SNEUI.toast(text, { kind: 'info', timeout: 8000, action: { label: 'Undo', onClick: function () { app.undo(); } } }); }
      else { app.toast(text, 'info'); }
    }
    function ensureVisible(id) {
      var hit = P.find(pal(), id);
      if (hit && hit.type === 'station' && V.closed[hit.zone.id]) { delete V.closed[hit.zone.id]; }
    }

    // ── the tree ──────────────────────────────────────────────────────────────────────────────────
    function syncUndo() {
      if (!undoBtn) { return; }
      var u = app.canUndo(), r = app.canRedo();
      undoBtn.disabled = !u;
      redoBtn.disabled = !r;
      undoBtn.title = u ? 'Undo: ' + app.undoLabel() + ' (Ctrl+Z)' : 'Nothing to undo';
      redoBtn.title = r ? 'Redo: ' + app.redoLabel() + ' (Ctrl+Y)' : 'Nothing to redo';
    }
    function drawTreeHead() {
      clear(treeBar);
      undoBtn = D.btn('↶', { variant: 'ghost', size: 'sm', ariaLabel: 'Undo', onClick: function () { app.undo(); } });
      redoBtn = D.btn('↷', { variant: 'ghost', size: 'sm', ariaLabel: 'Redo', onClick: function () { app.redo(); } });
      treeBar.appendChild(D.btn('＋ Room', { size: 'sm', title: 'Add a room after the selected one (a part of the place: hall, kitchen, garden)', onClick: function () { addRoom(); } }));
      treeBar.appendChild(D.btn('＋ Station', { size: 'sm', variant: 'primary', title: 'Add a station after the selected one (Insert)', onClick: function () { addStation(); } }));
      treeBar.appendChild(h('span', { class: 'pal-grow' }));
      treeBar.appendChild(undoBtn);
      treeBar.appendChild(redoBtn);
      treeBar.appendChild(D.btn('⚙', { variant: 'ghost', size: 'sm', ariaLabel: 'Palace settings', title: 'Palace settings', onClick: function () { select(pal().id, 'edit', 'palace:title'); } }));
      syncUndo();
    }
    function rowEl(r) {
      var on = r.id === V.sel;
      var props = { role: 'treeitem', 'aria-level': String(r.level), 'aria-selected': on ? 'true' : 'false', tabindex: on ? '0' : '-1', 'data-id': r.id, 'data-type': r.type };
      if (r.type === 'palace') {
        props['class'] = 'pal-prow';
        return h('div', props, [h('span', { class: 'pal-nm', text: '🏛 ' + r.label }), r.retired ? chip('Retired', 'retired') : null]);
      }
      if (r.type === 'zone') {
        props['class'] = 'pal-zrow pal-c-' + r.color;
        props['aria-expanded'] = r.expanded ? 'true' : 'false';
        var caret = h('span', { class: 'pal-caret', 'aria-hidden': 'true', text: r.expanded ? '▾' : '▸' });
        caret.addEventListener('click', function (e) { e.stopPropagation(); toggleZone(r.id); });
        return h('div', props, [caret, h('span', { class: 'pal-dot' }), h('span', { class: 'pal-nm', text: r.label }),
          h('span', { class: 'pal-cnt', text: r.filled + '/' + r.count, title: r.filled + ' of ' + D.plural(r.count, 'station') + ' hold something to remember' })]);
      }
      props['class'] = 'pal-strow';
      props.draggable = 'true';
      props['data-empty'] = r.empty ? 'true' : 'false';
      props['data-due'] = r.due ? 'true' : 'false';
      return h('div', props, [
        h('span', { class: 'pal-num', text: String(r.number) }),
        h('span', { class: 'pal-nm', text: r.label }),
        r.marker ? h('span', { class: 'pal-flag', title: 'Marker station: the walk stops here so you can check your count', 'aria-label': 'marker station', text: '⚑' }) : null,
        h('span', { class: 'pal-chip pal-cnt', 'data-kind': r.over ? 'warn' : null, text: r.items ? String(r.items) : '·',
          title: r.items ? D.plural(r.items, 'item') + (r.over ? ' — more than the ' + pal().settings.maxPerStation + ' you chose per station' : '') : 'Nothing stored here yet' })
      ]);
    }
    function rowFor(id) { return treeEl.querySelector('[data-id="' + id + '"]'); }
    function focusRow(id) {
      var el = rowFor(id);
      if (!el) { return; }
      if (el.focus) { el.focus(); }
      if (el.scrollIntoView) { el.scrollIntoView({ block: 'nearest' }); }
    }
    function drawTree() {
      var p = pal(), rows = treeRows(p, app.now(), V.closed), had = rowOf(treeEl, doc.activeElement), keepId = had ? had.getAttribute('data-id') : '';
      clear(treeEl);
      rows.forEach(function (r) { treeEl.appendChild(rowEl(r)); });
      if (keepId) { focusRow(keepId); }
    }
    function toggleZone(id, open) {
      var isOpen = !V.closed[id], want = open === undefined ? !isOpen : !!open;
      if (want === isOpen) { return; }
      if (want) { delete V.closed[id]; } else { V.closed[id] = true; }
      var sel = P.find(pal(), V.sel);
      if (!want && sel && sel.type === 'station' && sel.zone.id === id) { select(id, V.tab); return; }
      drawTree();
    }

    // ── heading, tabs and the body ────────────────────────────────────────────────────────────────
    function drawHead() {
      var p = pal(), hd = headingOf(p, V.sel);
      clear(headEl);
      headEl.appendChild(h('h2', { id: 'pal-insp-title', text: hd.title }));
      if (hd.type === 'station') {
        var prev = stationNeighbour(p, V.sel, -1), next = stationNeighbour(p, V.sel, 1);
        var back = D.btn('←', { size: 'sm', variant: 'ghost', ariaLabel: 'Previous station', title: prev ? 'The station before this one on the route' : 'This is the first station', disabled: !prev, onClick: function () { select(prev, V.tab, 'head:prev'); } });
        var fwd = D.btn('→', { size: 'sm', variant: 'ghost', ariaLabel: 'Next station', title: next ? 'The station after this one on the route' : 'This is the last station', disabled: !next, onClick: function () { select(next, V.tab, 'head:next'); } });
        back.setAttribute('data-focus', 'head:prev');
        fwd.setAttribute('data-focus', 'head:next');
        headEl.appendChild(back);
        headEl.appendChild(fwd);
      }
      headEl.appendChild(h('div', { class: 'pal-muted pal-small', style: { flexBasis: '100%' }, text: hd.crumb }));
    }
    function drawTabs() {
      clear(tabsEl);
      TABS.forEach(function (t) {
        var on = t.id === V.tab;
        var b = h('button', { type: 'button', class: 'sne-tab', role: 'tab', id: 'pal-tab-' + t.id, 'data-tab': t.id, 'data-focus': 'tab:' + t.id, 'aria-selected': on ? 'true' : 'false', tabindex: on ? '0' : '-1', title: t.hint, text: t.label });
        b.addEventListener('click', function () { select(V.sel, t.id, 'tab:' + t.id); });
        tabsEl.appendChild(b);
      });
      bodyEl.setAttribute('aria-labelledby', 'pal-tab-' + V.tab);
    }
    tabsEl.addEventListener('keydown', function (e) {
      var ids = TABS.map(function (t) { return t.id; }), i = ids.indexOf(V.tab), j = -1;
      if (e.key === 'ArrowRight') { j = (i + 1) % ids.length; }
      else if (e.key === 'ArrowLeft') { j = (i + ids.length - 1) % ids.length; }
      else if (e.key === 'Home') { j = 0; }
      else if (e.key === 'End') { j = ids.length - 1; }
      if (j < 0) { return; }
      e.preventDefault();
      select(V.sel, ids[j], 'tab:' + ids[j]);
    });
    function applyFocus() {
      var key = V.focus;
      V.focus = '';
      if (!key) { return; }
      var el = host.querySelector('[data-focus="' + key + '"]');
      if (!el) { return; }
      if (el.focus) { el.focus(); }
      if (el.select && /^(?:station|zone):name$/.test(key) && isGenericName(el.value)) { el.select(); }
      if (el.scrollIntoView) { el.scrollIntoView({ block: 'nearest' }); }
    }
    function drawBody() {
      destroyTool();
      clear(bodyEl);
      if (V.tab === 'map') { tool = T.mapTab(bodyEl, toolCtx); }
      else if (V.tab === 'check') { tool = T.checkTab(bodyEl, toolCtx); }
      else if (V.tab === 'plan') { tool = T.planTab(bodyEl, toolCtx); }
      else if (V.tab === 'versions') { tool = T.historyTab(bodyEl, toolCtx); }
      else { drawEditor(); }
      applyFocus();
    }
    function fullRedraw() {
      var p = pal();
      if (!p) { return; }
      if (!selectable(p, V.sel)) { V.sel = firstSelection(p); }
      ensureVisible(V.sel);
      remember();
      syncUndo();
      drawTree();
      drawHead();
      drawTabs();
      drawBody();
    }
    /** Select a palace, room or station and, if asked, switch tab. `light` only moves the marks (the map moves its own). */
    function select(id, tab, focusKey, light) {
      var p = pal(), sel = selectable(p, id) || V.sel, next = validTab(tab) || V.tab;
      var tabChanged = next !== V.tab, selChanged = sel !== V.sel;
      V.sel = sel;
      V.tab = next;
      V.focus = focusKey || '';
      remember();
      ensureVisible(sel);
      drawTree();
      drawHead();
      if (tabChanged) { drawTabs(); drawBody(); return; }
      if (light || V.tab === 'versions') { applyFocus(); return; }
      if (V.tab === 'map' && tool && tool.refresh) { tool.refresh(); applyFocus(); return; }
      if (selChanged || focusKey) { drawBody(); }
    }
    function go(id) {
      if (!id) { return; }
      select(id, V.tab);
      focusRow(id);
    }

    // ── adding, moving and deleting ───────────────────────────────────────────────────────────────
    function addRoom() {
      var p = pal(), hit = P.find(p, V.sel), at = p.zones.length, zid = P.uid('z'), prevSel = V.sel, prevTab = V.tab;
      if (hit && hit.zoneIndex !== undefined) { at = hit.zoneIndex + 1; }
      V.sel = zid;
      V.tab = 'edit';
      V.focus = 'zone:name';
      var after = edit(function (q) { return P.addZone(q, { id: zid, name: 'Room ' + (q.zones.length + 1) }, at); }, 'Add a room', { structural: true });
      if (!P.find(after, zid)) {
        V.sel = prevSel;
        V.tab = prevTab;
        V.focus = '';
        app.toast('A palace holds at most ' + P.LIMITS.zones + ' rooms.', 'warning');
        return '';
      }
      return zid;
    }
    /** A new station after the selected one (or at the end of the room / route). Its name box is ready for typing. */
    function addStation(zoneId, index) {
      var p = pal(), hit = P.find(p, V.sel), zid = zoneId || '', at = index, last = p.zones[p.zones.length - 1];
      if (!zid) {
        if (hit && hit.type === 'station') { zid = hit.zone.id; at = hit.stationIndex + 1; }
        else if (hit && hit.type === 'zone') { zid = hit.zone.id; at = hit.zone.stations.length; }
        else if (last) { zid = last.id; at = last.stations.length; }
      }
      var sid = P.uid('s'), prevSel = V.sel, prevTab = V.tab;
      V.sel = sid;
      V.tab = 'edit';
      V.focus = 'station:name';
      var after = edit(function (q) {
        var qq = q, z2 = zid;
        if (!qq.zones.length) { qq = P.addZone(qq, { name: 'Room 1' }); z2 = qq.zones[0].id; at = undefined; }
        else if (!z2 || !P.find(qq, z2)) { z2 = qq.zones[qq.zones.length - 1].id; at = undefined; }
        return P.addStation(qq, z2, { id: sid, name: '' }, at);
      }, 'Add a station', { structural: true });
      if (!P.find(after, sid)) {
        V.sel = prevSel;
        V.tab = prevTab;
        V.focus = '';
        app.toast('No more stations fit here (at most ' + P.LIMITS.stationsPerZone + ' in a room and ' + P.LIMITS.stations + ' in a palace).', 'warning');
        return '';
      }
      return sid;
    }
    /** "Add" from the library: carry on with the first empty station, or add one at the end of the route. */
    function startAdd() {
      var p = pal(), rt = P.route(p), i;
      for (i = 0; i < rt.length; i++) {
        if (!rt[i].station.items.length) { select(rt[i].station.id, 'edit', 'station:name'); return; }
      }
      if (!rt.length) { addStation(); return; }
      var lastZone = p.zones[p.zones.length - 1];
      addStation(lastZone.id, lastZone.stations.length);
    }
    function moveSelected(id, delta, focusKey) {
      var hit = P.find(pal(), id);
      if (!hit || (hit.type !== 'station' && hit.type !== 'zone')) { return; }
      if (focusKey) { V.focus = focusKey; }
      var after = edit(function (q) { return hit.type === 'zone' ? P.moveZone(q, id, delta) : P.moveStationBy(q, id, delta); }, hit.type === 'zone' ? 'Move a room' : 'Move a station', { structural: true });
      V.focus = '';
      var now = P.find(after, id);
      if (now && hit.type === 'zone') { app.announce('Room moved to position ' + (now.zoneIndex + 1) + ' of ' + after.zones.length + '.'); }
      else if (now) { app.announce('Station moved to position ' + P.numberOf(after, id) + ' of ' + P.route(after).length + '.'); }
    }
    /** Delete a room or station. Anything that holds items or review progress is confirmed first and a version is saved. */
    function removeSelected(id) {
      var p = pal(), info = removalInfo(p, id);
      if (!info.type) { return Promise.resolve(false); }
      var ask = info.confirm ? app.confirm(removalText(info), { title: info.type === 'zone' ? 'Delete this room?' : 'Delete this station?', okLabel: 'Delete', danger: true }) : Promise.resolve(true);
      return ask.then(function (ok) {
        if (!ok || V.dead) { return false; }
        var cur = pal();
        if (!P.find(cur, id)) { return false; }
        var after = afterRemoval(cur, id), prev = V.sel, sel = P.find(cur, V.sel);
        if (V.sel === id || (info.type === 'zone' && sel && sel.zone && sel.zone.id === id)) { V.sel = after; }
        var kind = info.type === 'zone' ? 'room' : 'station';
        var res = edit(function (q) { return info.type === 'zone' ? P.removeZone(q, id) : P.removeStation(q, id); }, 'Delete a ' + kind, { structural: true, version: info.items > 0 || info.reviewed > 0 ? 'Before deleting a ' + kind : undefined });
        if (P.find(res, id)) { V.sel = prev; return false; }
        undoToast('Deleted the ' + kind + ' \u201c' + info.name + '\u201d.');
        return true;
      });
    }

    // ── keyboard and drag & drop on the tree ──────────────────────────────────────────────────────
    function typeOfRow(rows, id) { for (var i = 0; i < rows.length; i++) { if (rows[i].id === id) { return rows[i]; } } return null; }
    treeEl.addEventListener('click', function (e) {
      var row = rowOf(treeEl, e.target);
      if (row) { select(row.getAttribute('data-id'), V.tab); }
    });
    treeEl.addEventListener('dblclick', function (e) {
      var row = rowOf(treeEl, e.target);
      if (row && row.getAttribute('data-type') === 'zone') { toggleZone(row.getAttribute('data-id')); }
    });
    treeEl.addEventListener('keydown', function (e) {
      var row = rowOf(treeEl, e.target), key = e.key;
      if (!row || e.ctrlKey || e.metaKey) { return; }
      var id = row.getAttribute('data-id'), type = row.getAttribute('data-type'), rows = treeRows(pal(), app.now(), V.closed), me = typeOfRow(rows, id);
      if (e.altKey && (key === 'ArrowUp' || key === 'ArrowDown')) { e.preventDefault(); moveSelected(id, key === 'ArrowUp' ? -1 : 1); return; }
      if (e.altKey || e.shiftKey) { return; }
      var to = '';
      if (key === 'ArrowDown') { to = neighbour(rows, id, 1); }
      else if (key === 'ArrowUp') { to = neighbour(rows, id, -1); }
      else if (key === 'Home') { to = rows.length ? rows[0].id : ''; }
      else if (key === 'End') { to = rows.length ? rows[rows.length - 1].id : ''; }
      else if (key === 'ArrowRight') {
        if (type === 'zone' && V.closed[id]) { e.preventDefault(); toggleZone(id, true); return; }
        var nx = type === 'zone' ? neighbour(rows, id, 1) : '', nr = nx ? typeOfRow(rows, nx) : null;
        if (nr && nr.type === 'station' && nr.zoneId === id) { to = nx; }
        else { return; }
      } else if (key === 'ArrowLeft') {
        if (type === 'zone' && !V.closed[id]) { e.preventDefault(); toggleZone(id, false); return; }
        if (type === 'station' && me) { to = me.zoneId; }
        else if (type === 'zone') { to = pal().id; }
        else { return; }
      } else if (key === 'Enter') {
        e.preventDefault();
        select(id, 'edit', type === 'station' ? 'station:name' : (type === 'zone' ? 'zone:name' : 'palace:title'));
        return;
      } else if (key === 'Delete') { e.preventDefault(); removeSelected(id); return; }
      else if (key === 'Insert') { e.preventDefault(); addStation(); return; }
      else { return; }
      e.preventDefault();
      go(to);
    });
    function clearDrop() {
      var marked = treeEl.querySelectorAll('[data-drop]');
      for (var i = 0; i < marked.length; i++) { marked[i].removeAttribute('data-drop'); }
    }
    function endDrag() {
      var dragging = treeEl.querySelectorAll('[data-dragging]');
      for (var i = 0; i < dragging.length; i++) { dragging[i].removeAttribute('data-dragging'); }
      clearDrop();
      V.dragId = '';
    }
    function dropAt(e) {
      var row = rowOf(treeEl, e.target);
      if (!row || !V.dragId || row.getAttribute('data-type') === 'palace') { return null; }
      var type = row.getAttribute('data-type'), after = false;
      if (type === 'station' && row.getBoundingClientRect) { var r = row.getBoundingClientRect(); after = e.clientY > r.top + r.height / 2; }
      var to = dropTarget(pal(), V.dragId, row.getAttribute('data-id'), after);
      return to ? { row: row, to: to, type: type, after: after } : null;
    }
    treeEl.addEventListener('dragstart', function (e) {
      var row = rowOf(treeEl, e.target);
      if (!row || row.getAttribute('data-type') !== 'station') { return; }
      V.dragId = row.getAttribute('data-id');
      row.setAttribute('data-dragging', 'true');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', V.dragId); } catch (x) { /* some browsers only allow it in certain events */ }
      }
    });
    treeEl.addEventListener('dragover', function (e) {
      var t = dropAt(e);
      clearDrop();
      if (!t) { return; }
      e.preventDefault();
      if (e.dataTransfer) { e.dataTransfer.dropEffect = 'move'; }
      t.row.setAttribute('data-drop', t.type === 'zone' ? 'into' : (t.after ? 'after' : 'before'));
    });
    treeEl.addEventListener('drop', function (e) {
      var t = dropAt(e), id = V.dragId;
      endDrag();
      if (!t) { return; }
      e.preventDefault();
      edit(function (q) { return P.moveStation(q, id, t.to); }, 'Move a station', { structural: true });
      select(id, V.tab);
      app.announce('Station moved to position ' + P.numberOf(pal(), id) + ' of ' + P.route(pal()).length + '.');
    });
    treeEl.addEventListener('dragend', endDrag);
    treeEl.addEventListener('dragleave', function (e) { if (!e.relatedTarget || !treeEl.contains(e.relatedTarget)) { clearDrop(); } });

    // ── the editors ───────────────────────────────────────────────────────────────────────────────
    function drawEditor() {
      var p = pal();
      if (V.sel === p.id) { paletteEditor(); return; }
      var hit = P.find(p, V.sel);
      if (!hit || hit.type === 'item') { bodyEl.appendChild(h('div', { class: 'pal-empty' }, [h('p', { text: 'Pick a room or a station in the route to edit it.' })])); return; }
      if (hit.type === 'zone') { zoneEditor(hit); } else { stationEditor(hit); }
    }
    function metaSave(key, value) {
      edit(function (q) { var patch = {}; patch[key] = value; return P.updateMeta(q, patch); }, 'Change the palace', { keep: true, coalesce: 'palace:' + key });
    }
    function settingSave(key, value) {
      edit(function (q) { var patch = {}; patch[key] = value; return P.updateSettings(q, patch); }, 'Change a palace setting', { keep: true, coalesce: 'set:' + key });
    }
    function numSetting(label, key, lo, hi, step, hint) {
      var c = h('input', { type: 'number', class: 'sne-input', min: String(lo), max: String(hi), step: String(step) });
      c.value = String(pal().settings[key]);
      c.addEventListener('input', function () { var n = Number(c.value); if (c.value !== '' && isFinite(n)) { settingSave(key, n); } });
      c.addEventListener('change', function () { c.value = String(pal().settings[key]); });
      return lab(label, c, hint);
    }
    function textSetting(label, key, hint, placeholder) {
      var c = h('input', { type: 'text', class: 'sne-input' });
      c.value = String(pal().settings[key]);
      if (placeholder) { c.setAttribute('placeholder', placeholder); }
      c.addEventListener('input', function () { settingSave(key, c.value); });
      c.addEventListener('change', function () { c.value = String(pal().settings[key]); });
      return lab(label, c, hint);
    }
    function boolSetting(label, key, hint) {
      var c = h('input', { type: 'checkbox' });
      c.checked = !!pal().settings[key];
      c.addEventListener('change', function () { settingSave(key, c.checked); });
      return h('div', { class: 'pal-field' }, [h('label', { class: 'pal-row' }, [c, h('span', { text: label })]), hint ? h('span', { class: 'pal-hint', text: hint }) : null]);
    }
    function setRetired(on) {
      var id = pal().id;
      if (root.PalaceLibrary && root.PalaceLibrary.setRetired) { root.PalaceLibrary.setRetired(app, id, on); return; }
      edit(function (q) { return on ? P.retire(q) : P.unretire(q); }, on ? 'Retire the palace' : 'Bring the palace back', { structural: true });
    }
    function reuseRoute() { if (root.PalaceLibrary && root.PalaceLibrary.reuse) { root.PalaceLibrary.reuse(app, pal().id, { open: false }); } }
    function hasProgress(p) { return P.route(p).some(function (r) { return r.station.srs && (r.station.srs.reps || r.station.srs.due); }); }

    function paletteEditor() {
      var p = pal(), retired = p.status === 'retired', st = P.stats(p), now = app.now();
      if (retired) {
        bodyEl.appendChild(h('div', { class: 'pal-callout', role: 'status' }, [h('b', { text: '💤 Retired. ' }), 'This palace no longer asks for reviews. You can still open it, walk it and export it. ',
          D.btn('Bring it back', { size: 'sm', onClick: function () { setRetired(false); } })]));
      }
      if (!st.stations) {
        bodyEl.appendChild(card('Start your route', [
          h('p', { text: 'A memory palace is a place you know well, walked in one fixed order. Add a room and its first stations: 5 to 10 distinct spots you could walk past with your eyes closed.' }),
          h('div', { class: 'pal-row' }, [D.btn('＋ Add a room and a station', { variant: 'primary', onClick: function () { addStation(); } }), D.btn('Paste a list in the Plan tab', { onClick: function () { select(p.id, 'plan', 'tab:plan'); } })])
        ]));
      }
      var title = box({ value: p.title, focus: 'palace:title', label: 'Palace title', onInput: function (v) { metaSave('title', v); },
        onChange: function () { var t = title.value.trim(); if (!t) { title.value = pal().title.trim(); } else { title.value = t; metaSave('title', t); } } });
      var topic = box({ value: p.topic, focus: 'palace:topic', label: 'Topic', placeholder: 'e.g. The planets, Spanish verbs, my talk on Friday', onInput: function (v) { metaSave('topic', v); }, onChange: function () { topic.value = topic.value.trim(); metaSave('topic', topic.value); } });
      var desc = box({ value: p.description, multiline: true, rows: 2, focus: 'palace:description', label: 'Description', onInput: function (v) { metaSave('description', v); } });
      var notes = box({ value: p.notes, multiline: true, rows: 2, focus: 'palace:notes', label: 'Private notes', onInput: function (v) { metaSave('notes', v); } });
      var mSel = h('select', { class: 'sne-input' }, P.METHODS.map(function (m) { return h('option', { value: m.id, text: m.icon + ' ' + m.label, selected: m.id === p.method }); }));
      var blurb = h('span', { class: 'pal-hint' });
      function paintBlurb() { var m = P.methodOf(pal().method); blurb.textContent = m.blurb + ' Best for: ' + m.bestFor; }
      paintBlurb();
      mSel.addEventListener('change', function () { metaSave('method', mSel.value); paintBlurb(); });
      var methodField = lab('What kind of place is it?', mSel);
      methodField.appendChild(blurb);
      bodyEl.appendChild(card('About this palace', [lab('Title', title), lab('Topic', topic, 'One subject per palace keeps the pictures from mixing.'), methodField,
        lab('Description', desc), lab('Private notes', notes, 'Only you see these.')]));

      bodyEl.appendChild(card('How walks and reviews behave', [
        h('div', { class: 'pal-grid2' }, [
          numSetting('Items per station', 'maxPerStation', 1, 6, 1, 'One or two pictures stay clear; three is the most the method advises.'),
          numSetting('A marker every … stations', 'markEvery', 0, 50, 1, 'A count check every 5th station keeps you from losing your place. 0 = none.'),
          numSetting('Seconds at each station', 'lingerSec', 5, 300, 5, 'How long a walk stays on a station before it moves on by itself.'),
          numSetting('Speech speed', 'rate', 0.5, 3, 0.1, 'For the spoken walk.')
        ]),
        h('div', { class: 'pal-grid2' }, [
          textSetting('Marker picture', 'markerImage', 'What you picture at every marker station.', 'e.g. a gold star'),
          textSetting('Voice language', 'voiceLang', 'A language code such as en, en-GB, de, fr or mr.', 'en')
        ]),
        boolSetting('Speak the walk aloud', 'voice', 'Uses a voice installed on this device.'),
        boolSetting('Move on by itself in a walk', 'autoAdvance', 'After the time above, go to the next station without a click.')
      ]));

      var ra = C.retireAdvice(p, now), re = C.reuseAdvice(p, now), life = [
        h('p', { class: 'pal-muted pal-small', text: 'A palace you know for good can be retired: it stops asking for reviews but stays to read, walk and export. To learn something new in the same place, reuse the route: the old pictures are cleared so they cannot fight the new ones.' })
      ];
      if (!retired && ra.suggest) { life.push(h('div', { class: 'pal-ok', role: 'status', text: ra.text })); }
      life.push(h('div', { class: 'pal-row' }, [
        retired ? D.btn('Bring it back', { onClick: function () { setRetired(false); } }) : D.btn('💤 Retire this palace', { onClick: function () { setRetired(true); } }),
        D.btn('♻ Reuse the route…', { disabled: !st.stations || !root.PalaceLibrary, title: 'Keep the places, clear the items, start fresh with new material', onClick: reuseRoute })
      ]));
      if (st.stations && st.items) { life.push(h('p', { class: 'pal-small pal-muted', text: re.headline })); }
      bodyEl.appendChild(card('Life of this palace', life));

      if (p.uses.length) {
        bodyEl.appendChild(card('Earlier uses of this route', [h('ul', { class: 'pal-small' }, p.uses.slice().reverse().map(function (u) {
          return h('li', { text: D.fmtDate(Date.parse(u.at)) + ' — ' + (u.topic || u.title) + ' (' + D.plural(u.items, 'item') + ' on ' + D.plural(u.stations, 'station') + ')' });
        }))], 'Each time the route is reused, the material it held is noted here.'));
      }
      if (hasProgress(p)) {
        bodyEl.appendChild(card('Review progress', [h('p', { class: 'pal-muted pal-small', text: 'Every station keeps its own review schedule. You can start all of them again; the items and pictures stay.' }),
          D.btn('Start all reviews again…', { variant: 'danger', onClick: function () {
            app.confirm('Start every station\u2019s review schedule again and clear the practice statistics? The items stay. A version is saved first and you can undo this.', { title: 'Start all reviews again?', okLabel: 'Start again', danger: true }).then(function (ok) {
              if (!ok || V.dead) { return; }
              edit(clearProgress, 'Clear review progress', { structural: true, version: 'Before clearing review progress' });
              undoToast('Review progress cleared.');
            });
          } })]));
      }
    }

    function zoneEditor(hit) {
      var p = pal(), z = hit.zone, zid = z.id, n = z.stations.length, adv = zoneAdvice(n);
      function save(patch, coalesce) { edit(function (q) { return P.updateZone(q, zid, patch); }, 'Change a room', { keep: true, coalesce: coalesce }); }
      var name = box({ value: z.name, focus: 'zone:name', label: 'Room name', placeholder: 'e.g. Front hall', onInput: function (v) { save({ name: v }, 'zone:name:' + zid); },
        onChange: function () { var t = name.value.trim() || 'Room ' + (hit.zoneIndex + 1); name.value = t; save({ name: t }, 'zone:name:' + zid); } });
      var notes = box({ value: z.notes, multiline: true, rows: 2, label: 'Room notes', focus: 'zone:notes', onInput: function (v) { save({ notes: v }, 'zone:notes:' + zid); } });
      var sw = h('div', { class: 'pal-swatches', role: 'radiogroup', 'aria-label': 'Room colour' });
      function paintSwatches() { for (var i = 0; i < sw.childNodes.length; i++) { sw.childNodes[i].setAttribute('aria-checked', sw.childNodes[i].getAttribute('data-color') === pal().zones[hit.zoneIndex].color ? 'true' : 'false'); } }
      P.COLORS.forEach(function (c) {
        var b = h('button', { type: 'button', class: 'pal-sw pal-c-' + c, role: 'radio', 'data-color': c, 'aria-checked': c === z.color ? 'true' : 'false', 'aria-label': c, title: c });
        b.addEventListener('click', function () { save({ color: c }, ''); paintSwatches(); });
        sw.appendChild(b);
      });
      bodyEl.appendChild(card('The room', [lab('Name', name), lab('Colour', sw, 'The colour marks this room in the route and on the map.'), lab('Notes', notes),
        h('div', { class: 'pal-row' }, [chip(D.plural(n, 'station'), adv.kind), h('span', { class: 'pal-muted pal-small', text: adv.text })])]));

      var list = h('ol', { class: 'pal-small' });
      z.stations.forEach(function (s) {
        var num = P.numberOf(p, s.id), b = D.btn(stationLabel(s, num), { size: 'sm', variant: 'ghost', title: s.items.length ? D.plural(s.items.length, 'item') : 'Nothing stored here yet', onClick: function () { select(s.id, 'edit', 'station:name'); } });
        list.appendChild(h('li', { value: String(num) }, [b]));
      });
      var addTa = box({ multiline: true, rows: 4, label: 'Stations to add, one per line', placeholder: 'Shoe rack\nCoat hooks\nMirror', focus: 'zone:add' });
      bodyEl.appendChild(card('Stations in this room', [n ? list : h('p', { class: 'pal-muted pal-small', text: 'No stations yet.' }),
        h('div', { class: 'pal-row' }, [D.btn('＋ Add a station here', { variant: 'primary', onClick: function () { addStation(zid, n); } })]),
        lab('Add several at once', addTa, 'One station per line. Name each after a real, distinct thing you would pass.'),
        D.btn('Add these stations', { onClick: function () {
          var parsed = P.parseRouteLines(addTa.value);
          if (!parsed.length) { app.toast('Type or paste some station names first.', 'warning'); return; }
          var made = null;
          V.focus = 'zone:add';
          edit(function (q) { made = T.appendRoute(q, parsed, zid); return made.palace; }, 'Add stations', { structural: true });
          V.focus = '';
          if (made && made.added) { app.announce(D.plural(made.added, 'station') + ' added.'); }
        } })]));

      var up = D.btn('↑ Earlier', { disabled: hit.zoneIndex === 0, onClick: function () { moveSelected(zid, -1, keyAfterMove('zone', hit.zoneIndex + 1, p.zones.length, -1)); } });
      var down = D.btn('↓ Later', { disabled: hit.zoneIndex >= p.zones.length - 1, onClick: function () { moveSelected(zid, 1, keyAfterMove('zone', hit.zoneIndex + 1, p.zones.length, 1)); } });
      up.setAttribute('data-focus', 'zone:up');
      down.setAttribute('data-focus', 'zone:down');
      bodyEl.appendChild(card('Room position', [h('p', { class: 'pal-muted pal-small', text: 'Room ' + (hit.zoneIndex + 1) + ' of ' + p.zones.length + '. The route runs through the rooms in this order.' }),
        h('div', { class: 'pal-row' }, [up, down, D.btn('🗑 Delete the room…', { variant: 'danger', onClick: function () { removeSelected(zid); } })])]));
    }

    // ── the station editor ────────────────────────────────────────────────────────────────────────
    /** After moving something one step, which of its "earlier / later" buttons will still be usable (the other one would be disabled). */
    function keyAfterMove(prefix, pos, total, delta) {
      var np = pos + delta;
      if (delta < 0) { return prefix + (np <= 1 ? ':down' : ':up'); }
      return prefix + (np >= total ? ':up' : ':down');
    }
    var toolCtx = { app: app, palace: pal, selected: function () { return V.sel; }, select: select, edit: edit, redraw: fullRedraw, setRetired: setRetired, reuse: reuseRoute };

    function stationEditor(hit) {
      var p = pal(), s = hit.station, sid = s.id, num = P.numberOf(p, sid), total = P.route(p).length, retired = p.status === 'retired', now = app.now();
      var info = reviewInfo(s, now, retired), lim = itemLimit(p, s);
      function save(patch, coalesce) { edit(function (q) { return P.updateStation(q, sid, patch); }, 'Change a station', { keep: true, coalesce: coalesce }); }

      var chips = h('div', { class: 'pal-row' }, [chip(info.label, info.kind)]);
      if (info.reps) { chips.appendChild(chip(D.plural(info.reps, 'review'), '')); }
      if (info.lapses) { chips.appendChild(chip(D.plural(info.lapses, 'lapse'), 'warn', 'Times you forgot this station')); }
      if (!retired && s.items.length && info.due) { chips.appendChild(chip('next review ' + D.rel(info.due, now), '')); }
      if (p.settings.markEvery > 0 && num % p.settings.markEvery === 0) { chips.appendChild(chip('⚑ Marker station', 'info', 'The walk stops here so you can check your count')); }
      chips.appendChild(h('span', { class: 'pal-grow' }));
      chips.appendChild(D.btn('🚶 Walk from here', { size: 'sm', title: 'Start a walk at this station', onClick: function () { app.go('walk', { from: sid }); } }));

      var name = box({ value: s.name, focus: 'station:name', label: 'Station name', placeholder: 'Name the real thing you see, e.g. Coat rack', onInput: function (v) { save({ name: v }, 'st:name:' + sid); },
        onChange: function () { var t = name.value.trim() || 'Station ' + num; name.value = t; save({ name: t }, 'st:name:' + sid); } });
      var desc = box({ value: s.description, multiline: true, rows: 2, focus: 'station:description', label: 'What makes the spot unique', placeholder: 'Colour, texture, smell, what is next to it. Enough to find it with your eyes closed.', onInput: function (v) { save({ description: v }, 'st:desc:' + sid); } });
      var lead = box({ value: s.leadIn, focus: 'station:leadIn', label: 'The way from the previous station', placeholder: 'e.g. Turn left past the stairs', onInput: function (v) { save({ leadIn: v }, 'st:lead:' + sid); } });
      bodyEl.appendChild(card('The place', [chips, lab('Name', name, 'Name the real thing you see: a coat rack, not “entrance”. Every station must look different from its neighbours.'),
        lab('What makes it unique', desc), lab('How you get here from the previous station', lead, 'A short path keeps the route in one fixed order, so you never skip a spot.')]));

      var file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Choose a photo' });
      function pickPhoto() { file.value = ''; file.click(); }
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) { return; }
        D.imageToData(f, 1280).then(function (img) {
          if (V.dead) { return; }
          edit(function (q) { return P.updateStation(q, sid, { photo: { data: img.data, w: img.w, h: img.h } }); }, 'Change a photo', { structural: true });
        }, function (e) { app.toast(e && e.message ? e.message : 'That picture could not be read.', 'warning'); });
      });
      // the 🎨 button: the text to give an image model so it can draw this station (saved with the station, the editor stays in place)
      function savePrompt(text) { edit(function (q) { return P.updateStation(q, sid, { imagePrompt: text }); }, 'Change an image prompt', { keep: true }); }
      var promptBtn = root.PalaceArtUI && root.PalaceArtUI.promptButton ? root.PalaceArtUI.promptButton({ app: app, id: sid, save: savePrompt }) : null;
      var shot = [file];
      if (s.photo) {
        shot.push(h('img', { class: 'pal-photo', src: s.photo.data, alt: 'Photo of ' + stationLabel(s, num) }));
        shot.push(h('div', { class: 'pal-row' }, [D.btn('Replace the photo', { size: 'sm', onClick: pickPhoto }),
          D.btn('Remove', { size: 'sm', variant: 'ghost', onClick: function () { edit(function (q) { return P.updateStation(q, sid, { photo: null }); }, 'Remove a photo', { structural: true }); } }), promptBtn]));
      } else {
        shot.push(h('p', { class: 'pal-muted pal-small', text: 'A photo of the real spot makes the station unmistakable. It stays in this browser.' + (promptBtn ? ' The 🎨 button gives you a prompt for an image model that can draw this station instead.' : '') }));
        shot.push(h('div', { class: 'pal-row' }, [D.btn('＋ Add a photo', { size: 'sm', onClick: pickPhoto }), promptBtn]));
      }
      bodyEl.appendChild(card('Photo (optional)', shot));

      // what to remember here
      var kids = [], more = h('div', { class: 'pal-row' });
      more.appendChild(h('div', { class: 'pal-grow' }, [chip(lim.count + ' of ' + lim.max + ' items', lim.over ? 'warn' : '', 'One or two items per station stay clear; three is the most the method advises. Your limit for this palace is ' + lim.max + '.')]));
      var addBtn = D.btn('＋ Add an item', { variant: 'primary', size: 'sm', disabled: lim.full, title: lim.full ? 'A station holds at most ' + lim.hard + ' items' : 'Add something to remember at this station', onClick: addItemNow });
      addBtn.setAttribute('data-focus', 'items:add');
      more.appendChild(addBtn);
      if (root.PalaceAI && root.PalaceAI.openImages && s.items.length) {
        more.appendChild(D.btn('✨ Write pictures', { size: 'sm', title: 'Let the AI suggest a vivid picture for every item here; you read and edit them first',
          onClick: function () { root.PalaceAI.openImages(app, { ids: s.items.map(function (it) { return it.id; }) }); } }));
      }
      kids.push(more);
      if (lim.over) {
        kids.push(h('div', { class: 'pal-callout', role: 'status' }, ['This station holds ' + lim.count + ' items, more than the ' + lim.max + ' you chose. Crowded stations blur together. ',
          D.btn('Spread the extras along the route', { size: 'sm', onClick: spread })]));
      }
      if (!s.items.length) {
        kids.push(h('p', { class: 'pal-muted pal-small', text: 'Nothing here yet. Add what you want to remember at this spot, then picture it doing something vivid right here.' }));
      }
      s.items.forEach(function (it, i) { kids.push(itemCard(s, it, i, s.items.length)); });
      bodyEl.appendChild(card('What to remember here', kids, '1–2 items per station is best; 3 is the most that stays clear. Link each item to the spot with one vivid picture.'));

      // where the station sits on the route
      var roomSel = h('select', { class: 'sne-input', 'aria-label': 'Room' }, p.zones.map(function (z, zi) { return h('option', { value: z.id, text: zoneLabel(z, zi), selected: z.id === hit.zone.id }); }));
      roomSel.addEventListener('change', function () {
        var to = roomSel.value;
        edit(function (q) { return P.moveStation(q, sid, { zoneId: to }); }, 'Move a station to another room', { structural: true });
        app.announce('Station moved to position ' + P.numberOf(pal(), sid) + ' of ' + P.route(pal()).length + '.');
      });
      var earlier = D.btn('↑ Earlier', { disabled: !stationNeighbour(p, sid, -1), onClick: function () { moveSelected(sid, -1, keyAfterMove('station', num, total, -1)); } });
      var later = D.btn('↓ Later', { disabled: !stationNeighbour(p, sid, 1), onClick: function () { moveSelected(sid, 1, keyAfterMove('station', num, total, 1)); } });
      earlier.setAttribute('data-focus', 'station:up');
      later.setAttribute('data-focus', 'station:down');
      var foot = [h('p', { class: 'pal-muted pal-small', text: 'Station ' + num + ' of ' + total + '. The walk visits the stations in this order.' }), lab('Room', roomSel), h('div', { class: 'pal-row' }, [earlier, later])];
      var acts = h('div', { class: 'pal-row' });
      if (s.srs && (s.srs.reps || s.srs.due)) {
        acts.appendChild(D.btn('Start this station\u2019s reviews again…', { onClick: function () {
          app.confirm('Start the review schedule of this station again? The items stay.', { title: 'Start again?', okLabel: 'Start again' }).then(function (ok) {
            if (!ok || V.dead) { return; }
            edit(function (q) { return P.updateStation(q, sid, { srs: P.newSrs() }); }, 'Restart a station\u2019s reviews', { structural: true });
            undoToast('This station\u2019s reviews start again.');
          });
        } }));
      }
      acts.appendChild(D.btn('🗑 Delete the station…', { variant: 'danger', onClick: function () { removeSelected(sid); } }));
      foot.push(acts);
      bodyEl.appendChild(card('Place on the route', foot));

      function addItemNow() {
        var iid = P.uid('i');
        V.focus = 'item:' + iid + ':text';
        var after = edit(function (q) { return P.addItem(q, sid, { id: iid }); }, 'Add an item', {});
        if (!P.find(after, iid)) { V.focus = ''; app.toast('A station holds at most ' + P.LIMITS.itemsPerStation + ' items.', 'warning'); }
      }
      function spread() {
        var res = null;
        V.focus = 'items:add';
        edit(function (q) { res = spillItems(q, sid); return res.palace; }, 'Spread extra items along the route', { structural: true, version: 'Before spreading items' });
        V.focus = '';
        if (res && res.moved) { undoToast('Moved ' + D.plural(res.moved, 'item') + ' to ' + D.plural(res.created, 'new station') + ' right after this one. Name each new station and give it a picture.'); }
      }
    }

    function itemCard(station, item, idx, count) {
      var iid = item.id, starters = null, autoKind = item.kind === 'point' ? 'point' : '';
      function commit(patch, label, coalesce) { return edit(function (q) { return P.updateItem(q, iid, patch); }, label, { keep: true, coalesce: coalesce }); }
      function current() { var at = P.find(pal(), iid); return at && at.type === 'item' ? at : null; }

      var kindSel = h('select', { class: 'sne-input', 'aria-label': 'Type of item' }, P.KINDS.map(function (k) { return h('option', { value: k.id, text: k.label, selected: k.id === item.kind }); }));
      kindSel.addEventListener('change', function () { V.touched[iid] = true; commit({ kind: kindSel.value }, 'Change the type of an item', 'item:kind:' + iid); });
      var coach = h('div', { class: 'pal-coach' }), imageBox = null;
      function paintCoach() {
        var at = current();
        if (!at) { return; }
        if (!starters) { starters = C.imageStarters(at.item, at.station); }
        fillCoach(coach, at.item, at.station, at.item.image && at.item.image.trim() ? null : starters, function (txt) {
          imageBox.value = txt;
          commit({ image: txt }, 'Start a picture', 'item:image:' + iid);
          paintCoach();
          if (imageBox.focus) { imageBox.focus(); }
        });
      }
      function suggestKind(v) {
        if (V.touched[iid] || (kindSel.value !== 'point' && kindSel.value !== autoKind)) { return null; }
        var guess = C.suggestKind(v);
        if (guess === kindSel.value) { return null; }
        autoKind = guess;
        kindSel.value = guess;
        return guess;
      }
      var textBox = box({ value: item.text, focus: 'item:' + iid + ':text', label: 'What to remember', placeholder: 'e.g. Mercury: the closest planet to the Sun',
        onInput: function (v) {
          var patch = { text: v }, guess = suggestKind(v);
          if (guess) { patch.kind = guess; }
          commit(patch, 'Write an item', 'item:text:' + iid);
          paintCoach();
        },
        onChange: function () { var t = textBox.value.trim(); textBox.value = t; commit({ text: t }, 'Write an item', 'item:text:' + iid); starters = null; paintCoach(); } });
      var detail = box({ value: item.detail, multiline: true, rows: 2, focus: 'item:' + iid + ':detail', label: 'Answer or detail', placeholder: 'Optional: the answer, the meaning, the number',
        onInput: function (v) { commit({ detail: v }, 'Write a detail', 'item:detail:' + iid); } });
      imageBox = box({ value: item.image, multiline: true, rows: 3, focus: 'item:' + iid + ':image', label: 'The picture you will see', placeholder: 'What happens at this spot? Make it vivid and moving, a bit odd, with a sound, a smell or a feeling.',
        onInput: function (v) { commit({ image: v }, 'Write a picture', 'item:image:' + iid); paintCoach(); },
        onChange: function () { imageBox.value = imageBox.value.trim(); commit({ image: imageBox.value }, 'Write a picture', 'item:image:' + iid); paintCoach(); } });
      paintCoach();

      function moveBy(delta) {
        var key = keyAfterMove('item:' + iid, idx + 1, count, delta);
        V.focus = key;
        edit(function (q) { return P.moveItem(q, iid, { delta: delta }); }, 'Move an item', { structural: true });
        V.focus = '';
      }
      var upB = D.btn('↑', { size: 'sm', variant: 'ghost', ariaLabel: 'Move this item up', title: 'Earlier at this station', disabled: idx === 0, onClick: function () { moveBy(-1); } });
      var downB = D.btn('↓', { size: 'sm', variant: 'ghost', ariaLabel: 'Move this item down', title: 'Later at this station', disabled: idx >= count - 1, onClick: function () { moveBy(1); } });
      var rmB = D.btn('✕', { size: 'sm', variant: 'ghost', ariaLabel: 'Remove this item', title: 'Remove this item', onClick: function () {
        var at = current(), had = at && (at.item.text || at.item.detail || at.item.image);
        V.focus = 'items:add';
        edit(function (q) { return P.removeItem(q, iid); }, 'Remove an item', { structural: true });
        V.focus = '';
        if (had) { undoToast('Item removed.'); }
      } });
      upB.setAttribute('data-focus', 'item:' + iid + ':up');
      downB.setAttribute('data-focus', 'item:' + iid + ':down');

      // the list of stations is only built when the menu is first used (a palace can hold hundreds)
      var dest = h('select', { class: 'sne-input', 'aria-label': 'Move this item to another station' }, [h('option', { value: '', text: 'Move to another station…' })]), filled = false;
      function fillDest() {
        if (filled) { return; }
        filled = true;
        P.route(pal()).forEach(function (r) {
          if (r.station.id === station.id || r.station.items.length >= P.LIMITS.itemsPerStation) { return; }
          dest.appendChild(h('option', { value: r.station.id, text: r.index + '. ' + stationLabel(r.station, r.index) + (r.station.items.length ? ' (' + r.station.items.length + ')' : '') }));
        });
      }
      dest.addEventListener('focus', fillDest);
      dest.addEventListener('mousedown', fillDest);
      dest.addEventListener('change', function () {
        var to = dest.value;
        if (!to) { return; }
        V.focus = 'items:add';
        edit(function (q) { return P.moveItem(q, iid, { stationId: to }); }, 'Move an item to another station', { structural: true });
        V.focus = '';
        app.announce('Item moved to station ' + P.numberOf(pal(), to) + '.');
      });

      return h('div', { class: 'pal-item', 'data-item': iid }, [
        h('div', { class: 'pal-row' }, [h('span', { class: 'pal-num', text: String(idx + 1) }), h('div', { class: 'pal-grow' }, [kindSel]), upB, downB, rmB]),
        lab('What to remember', textBox), lab('Answer or detail', detail), lab('The picture you will see', imageBox, 'The picture is what you recall at the station. Put the item itself into it.'),
        coach, artPicker(station, item), h('div', { class: 'pal-row' }, [dest])
      ]);
    }

    /** The small picture (emoji, icon, photo or AI drawing) that goes with an item; the card around it is not redrawn when it changes. */
    function artPicker(station, item) {
      var iid = item.id;
      if (!root.PalaceArtUI) { return null; }
      var ui = root.PalaceArtUI.picker({
        key: iid, item: item, station: station,
        read: function () { var at = P.find(pal(), iid); return at && at.type === 'item' ? { item: at.item, station: at.station } : { item: item, station: station }; },
        onChange: function (a) { edit(function (q) { return P.updateItem(q, iid, { art: a }); }, a ? 'Choose a picture' : 'Remove a picture', { keep: true }); },
        announce: function (t) { app.announce(t); }
      });
      return h('div', { class: 'pal-field', role: 'group', 'aria-label': 'A small picture for this item' }, [ui]);
    }

    // ── staying in step with the palace ───────────────────────────────────────────────────────────
    // A text edit made in this editor only refreshes the tree and heading a moment later (the field you type in is never redrawn);
    // anything else (undo, AI, import, a change from another tab of the editor) redraws it all.
    var treeSoon = D.debounce(function () { if (!V.dead) { drawTree(); } }, 120);
    var headSoon = D.debounce(function () { if (!V.dead) { drawHead(); } }, 120);
    off = app.onChange(function (ev) {
      if (V.dead || !ev || ev.kind !== 'palace') { return; }
      if (ev.progress) { treeSoon(); return; }
      if (V.keep) { treeSoon(); headSoon(); syncUndo(); return; }
      fullRedraw();
    });

    drawTreeHead();
    if (typeof opts.focus === 'string' && opts.focus) { V.focus = opts.focus; }
    fullRedraw();
    if (opts.startAdd) { startAdd(); }

    return {
      destroy: function () {
        V.dead = true;
        if (off) { off(); off = null; }
        destroyTool();
        remember();
      },
      select: select,
      redraw: fullRedraw,
      state: function () { return { sel: V.sel, tab: V.tab }; }
    };
  }

  return {
    render: render, TABS: TABS, treeRows: treeRows, selectable: selectable, firstSelection: firstSelection, neighbour: neighbour,
    stationNeighbour: stationNeighbour, afterRemoval: afterRemoval, dropTarget: dropTarget, spillItems: spillItems, clearProgress: clearProgress,
    headingOf: headingOf, reviewInfo: reviewInfo, itemLimit: itemLimit, zoneAdvice: zoneAdvice, removalInfo: removalInfo, removalText: removalText,
    isGenericName: isGenericName, validTab: validTab, stationLabel: stationLabel, zoneLabel: zoneLabel
  };
}));
