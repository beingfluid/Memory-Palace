/*
 * 🏛 Memory palace — tools next to the editor (browser). Classic script (window.PalaceBuildTools), also module.exports for the pure parts.
 * The map tab, the health check, the planner (capacity, quick add, Major system) and the list of saved versions.
 * Every tab function gets ctx = {app, palace(), selected(), select(id, tab, focusKey), edit(fn, label, opts), redraw()} from build.js and
 * returns {destroy()}. Palaces change only through ctx.edit() (pure functions of SNEPalace, one undo step each).
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.PalaceBuildTools = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  function mod(name, file) {
    var g = root || {};
    if (g[name]) { return g[name]; }
    if (typeof require === 'function') { try { return require(file); } catch (e) { return null; } }
    return null;
  }
  var D = mod('PalaceDom', './dom.js'), P = mod('SNEPalace', '../shared/memory-palace-core.js'), L = mod('SNEPalaceLearn', '../shared/memory-palace-learn.js'),
    C = mod('SNEPalaceCoach', '../shared/memory-palace-coach.js');
  var h = D.h, clear = D.clear;

  // ── pure helpers ────────────────────────────────────────────────────────────────────────────────
  /** Add rooms and stations from parseRouteLines() output. into = a zone id to put every station in (else each parsed room becomes a new zone). */
  function appendRoute(p, zones, into) {
    var q = p, zc = 0, sc = 0, dropped = 0;
    (zones || []).forEach(function (z) {
      var zid = into;
      if (!zid) {
        var before = q;
        q = P.addZone(q, { name: z.name });
        if (q === before) { dropped += z.stations.length; return; }
        zid = q.zones[q.zones.length - 1].id;
        zc++;
      }
      z.stations.forEach(function (s) {
        var prev = q;
        q = P.addStation(q, zid, { name: s.name, description: s.description || '' });
        if (q === prev) { dropped++; } else { sc++; }
      });
    });
    return { palace: q, zones: zc, stations: sc, dropped: dropped };
  }
  /** Which item / station / zone to show for a coach finding. → {id, tab, focusKey} or null */
  function issueTarget(p, issue) {
    if (!issue) { return null; }
    var tab = issue.action === 'tidy-map' ? 'map' : (issue.action === 'use-major' ? 'plan' : 'edit');
    var ids = issue.itemIds || [], i, hit;
    for (i = 0; i < ids.length; i++) {
      hit = P.find(p, ids[i]);
      if (hit && hit.type === 'item') {
        var field = issue.action === 'write-images' || issue.action === 'improve-images' ? 'image' : 'text';
        return { id: hit.station.id, tab: tab, focusKey: 'item:' + hit.item.id + ':' + field };
      }
    }
    ids = issue.stationIds || [];
    for (i = 0; i < ids.length; i++) {
      hit = P.find(p, ids[i]);
      if (hit && hit.type === 'station') { return { id: hit.station.id, tab: tab, focusKey: issue.action === 'rename-stations' ? 'station:name' : (issue.action === 'describe' ? 'station:description' : '') }; }
    }
    ids = issue.zoneIds || [];
    for (i = 0; i < ids.length; i++) {
      hit = P.find(p, ids[i]);
      if (hit && hit.type === 'zone') { return { id: hit.zone.id, tab: tab, focusKey: '' }; }
    }
    return null;
  }
  /** What changed between a saved version and the open palace. → {added[], removed[], itemsChanged, itemsAdded, itemsRemoved} */
  function compareVersions(cur, old) {
    var a = {}, b = {}, out = { added: [], removed: [], itemsChanged: 0, itemsAdded: 0, itemsRemoved: 0 };
    P.route(cur).forEach(function (r) { a[r.station.id] = r.station; });
    P.route(old).forEach(function (r) { b[r.station.id] = r.station; });
    Object.keys(a).forEach(function (id) { if (!b[id]) { out.added.push(a[id].name); } });
    Object.keys(b).forEach(function (id) { if (!a[id]) { out.removed.push(b[id].name); } });
    var ia = {}, ib = {};
    P.itemsFlat(cur).forEach(function (f) { ia[f.item.id] = f.item; });
    P.itemsFlat(old).forEach(function (f) { ib[f.item.id] = f.item; });
    Object.keys(ia).forEach(function (id) {
      if (!ib[id]) { out.itemsAdded++; } else if (ib[id].text !== ia[id].text || ib[id].image !== ia[id].image || ib[id].detail !== ia[id].detail) { out.itemsChanged++; }
    });
    Object.keys(ib).forEach(function (id) { if (!ia[id]) { out.itemsRemoved++; } });
    return out;
  }
  /** A restored version keeps the review progress of stations that still exist (restoring text must not wipe a month of practice). */
  function keepProgress(restored, current) {
    var srs = {};
    P.route(current).forEach(function (r) { srs[r.station.id] = r.station.srs; });
    var zones = restored.zones.map(function (z) {
      return Object.assign({}, z, { stations: z.stations.map(function (s) { return srs[s.id] ? Object.assign({}, s, { srs: srs[s.id] }) : s; }) });
    });
    return Object.assign({}, restored, { zones: zones, stats: current.stats });
  }
  function versionText(v, now) {
    var bits = [D.fmtDateTime(v.at)];
    if (v.label) { bits.push(v.label); } else if (v.reason) { bits.push(v.reason); }
    return bits.join(' — ') + ' (' + D.rel(v.at, now) + ')';
  }
  /** Everything the Major-system helper shows for a number. */
  function majorInfo(number, group) {
    var digits = String(number == null ? '' : number).replace(/[^0-9]/g, '');
    return { digits: digits, sounds: L.majorEncode(digits), pegs: L.majorPegs(digits, group === 1 ? 1 : 2) };
  }

  // ── small UI pieces ─────────────────────────────────────────────────────────────────────────────
  function meter(pct, label) {
    var v = Math.max(0, Math.min(100, Math.round(pct)));
    return h('div', { class: 'pal-meter', role: 'img', 'aria-label': label || v + '%', 'data-level': C.levelOf(v), style: { '--v': String(v) } }, [h('i')]);
  }
  function section(title, kids, hint) {
    return h('section', { class: 'pal-card', style: { marginBottom: 'var(--sne-space-3)' } }, [h('h3', { class: 'pal-h2', text: title }), hint ? h('p', { class: 'pal-muted pal-small', text: hint }) : null].concat(kids));
  }
  function numberField(label, o) {
    var input = h('input', { type: 'number', class: 'sne-input', min: o.min, max: o.max, step: o.step || 1, value: String(o.value), 'aria-label': label });
    return { el: h('div', { class: 'pal-field' }, [h('label', { text: label }), input]), input: input };
  }
  function selectField(label, options, value) {
    var sel = h('select', { class: 'sne-input', 'aria-label': label }, options.map(function (o) { return h('option', { value: String(o.value), text: o.label, selected: String(o.value) === String(value) }); }));
    return { el: h('div', { class: 'pal-field' }, [h('label', { text: label }), sel]), select: sel };
  }

  // ── map tab ─────────────────────────────────────────────────────────────────────────────────────
  function mapTab(host, ctx) {
    var M = root.PalaceMap;
    var info = h('p', { class: 'pal-muted pal-small' }), problems = h('div'), unplaced = h('div');
    var file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', class: 'sne-visually-hidden', tabindex: '-1', 'aria-label': 'Floor plan picture' });
    var bar = h('div', { class: 'pal-row', style: { marginBottom: 'var(--sne-space-2)' } });
    var map = M.create({
      editable: true,
      onSelect: function (id) { ctx.select(id, 'map', '', true); refresh(); },
      onMove: function (id, pos) {
        ctx.edit(function (p) { var q = P.layout(p).mode === 'auto' ? P.freezePositions(p) : p; return P.setPos(q, id, pos); }, 'Move a station on the map', { keep: true, coalesce: 'move:' + id });
        refresh();
      },
      onAdd: function (pt) {
        var p = ctx.palace(), lay = P.layout(p);
        if (lay.mode === 'plan' && lay.unplaced.length) { place(lay.unplaced[0], pt); return; }
        var sid = P.uid('s'), sel = P.find(p, ctx.selected());
        ctx.edit(function (q0) {
          var q = P.layout(q0).mode === 'auto' ? P.freezePositions(q0) : q0;
          if (!q.zones.length) { q = P.addZone(q, { name: 'Room 1' }); }
          var zid = sel && sel.zone ? sel.zone.id : q.zones[q.zones.length - 1].id;
          return P.addStation(q, zid, { id: sid, name: '', pos: pt });
        }, 'Add a station on the map', { keep: true });
        ctx.select(sid, 'map', '', true);
        refresh();
        D.ask({ title: 'New station', label: 'What is at this spot?', placeholder: 'e.g. Coat rack', hint: 'Name it after the real thing you see there.', okLabel: 'Name it' }).then(function (name) {
          if (name && name.trim()) { ctx.edit(function (q) { return P.updateStation(q, sid, { name: name.trim() }); }, 'Name a station', { keep: true }); }
          refresh();
        });
      },
      label: 'Map of the route. Drag a station to move it, or focus it and use the arrow keys.'
    });
    function place(id, at) {
      ctx.edit(function (p) { return P.setPos(p, id, at); }, 'Place a station on the plan', { keep: true });
      refresh();
    }
    function refresh() {
      var p = ctx.palace(), lay = P.layout(p), spec = map.set(p, { selected: ctx.selected(), issues: true });
      info.textContent = lay.mode === 'plan' ? 'Your floor plan is behind the stations. Double-click the plan to put the next station there. Drag a station to move it.'
        : (lay.mode === 'manual' ? 'You placed some stations by hand. “Auto-arrange” lets the map arrange them again.' : 'The map arranges itself. Drag a station to take over, or add a floor plan and place the stations on it.');
      clear(bar);
      bar.appendChild(D.btn(p.plan ? '🖼 Change the floor plan' : '🖼 Add a floor plan', { size: 'sm', onClick: function () { file.click(); } }));
      if (p.plan) { bar.appendChild(D.btn('Remove the plan', { size: 'sm', onClick: function () { ctx.edit(function (q) { return P.setPlan(q, null); }, 'Remove the floor plan', { version: true }); refresh(); } })); }
      if (lay.mode === 'manual') { bar.appendChild(D.btn('↺ Auto-arrange', { size: 'sm', onClick: function () { ctx.edit(function (q) { return P.clearPositions(q); }, 'Auto-arrange the map'); refresh(); } })); }
      bar.appendChild(h('span', { class: 'pal-chip', text: lay.mode === 'plan' ? 'Floor plan' : (lay.mode === 'manual' ? 'Placed by hand' : 'Automatic') }));
      clear(unplaced);
      if (lay.unplaced.length) {
        var rt = P.route(p), box = h('div', { class: 'pal-card', style: { marginTop: 'var(--sne-space-3)' } }, [h('h3', { class: 'pal-h2', text: 'Not on the plan yet (' + lay.unplaced.length + ')' }),
          h('p', { class: 'pal-muted pal-small', text: 'Place each one next to the station before it, then drag it to the right spot. You can also double-click the plan to place the next one.' })]);
        var row = h('div', { class: 'pal-row' });
        lay.unplaced.slice(0, 40).forEach(function (id) {
          var r = rt.filter(function (x) { return x.station.id === id; })[0], prev = null;
          for (var i = rt.indexOf(r) - 1; i >= 0; i--) { if (lay.stations[rt[i].station.id]) { prev = rt[i].station.id; break; } }
          row.appendChild(D.btn(r.index + '. ' + (r.station.name || 'unnamed'), { size: 'sm', title: 'Place this station', onClick: function () { place(id, P.placeNear(P.layout(ctx.palace()), prev)); } }));
        });
        box.appendChild(row);
        unplaced.appendChild(box);
      }
      clear(problems);
      if (spec.issues.length) {
        problems.appendChild(h('h3', { class: 'pal-h2', text: 'On the map', style: { marginTop: 'var(--sne-space-3)' } }));
        spec.issues.slice(0, 8).forEach(function (i) { problems.appendChild(h('div', { class: 'pal-issue', 'data-sev': i.type === 'overlap' ? 'info' : 'warn' }, [h('span', { text: i.type === 'overlap' ? 'ℹ' : '⚠', 'aria-hidden': 'true' }), h('span', { class: 'pal-grow', text: i.text })])); });
      }
    }
    file.addEventListener('change', function () {
      var f = file.files && file.files[0];
      file.value = '';
      if (!f) { return; }
      D.imageToData(f, 1600).then(function (img) { ctx.edit(function (p) { return P.setPlan(p, img); }, 'Add a floor plan', { version: true }); refresh(); }, function () { ctx.app.toast('That picture could not be read.', 'warning'); });
    });
    host.appendChild(h('div', { class: 'pal-card' }, [bar, file, info, map.el, unplaced, problems]));
    refresh();
    return { destroy: function () { map.destroy(); }, refresh: refresh };
  }

  // ── check tab ───────────────────────────────────────────────────────────────────────────────────
  function checkTab(host, ctx) {
    var p = ctx.palace(), now = ctx.app.now();
    var hs = C.healthScore(p, now), res = C.checkPalace(p), steps = C.nextSteps(p, now);
    var parts = [['Structure', hs.parts.structure, 30], ['Pictures', hs.parts.images, 30], ['Coverage', hs.parts.coverage, 20], ['Review', hs.parts.review, 20]];
    host.appendChild(h('div', { class: 'pal-card', style: { marginBottom: 'var(--sne-space-3)' } }, [
      h('div', { class: 'pal-score' }, [h('b', { text: String(hs.score), 'aria-label': 'Health score ' + hs.score + ' out of 100' }), h('div', { class: 'pal-grow' }, [h('strong', { text: hs.label }),
        h('span', { class: 'pal-muted pal-small', text: hs.pending ? 'The review part grows once you start practising.' : 'Structure, pictures, coverage and review added up.' })]),
        root.PalaceAI && root.PalaceAI.openAsk ? D.btn('✨ Ask the coach', { size: 'sm', id: 'pal-ai-ask', title: 'Ask a question about this palace', onClick: function () { root.PalaceAI.openAsk(ctx.app, {}); } }) : null]),
      h('div', { class: 'pal-parts' }, parts.map(function (x) {
        return h('div', { class: 'pal-part' }, [h('span', {}, [h('b', { text: x[0] }), h('span', { class: 'pal-muted', text: '  ' + Math.round(x[1] * 10) / 10 + ' / ' + x[2] })]), meter(x[2] ? x[1] / x[2] * 100 : 0, x[0] + ' ' + Math.round(x[1]) + ' of ' + x[2])]);
      }))]));
    if (steps.length) {
      var nx = section('What to do next', []);
      steps.forEach(function (s) { nx.appendChild(h('div', { class: 'pal-next' }, [h('div', { class: 'pal-grow' }, [h('b', { text: s.title }), h('span', { class: 'pal-muted', text: s.text })]), D.btn(stepLabel(s.action), { variant: 'primary', size: 'sm', onClick: function () { doStep(s); } })])); });
      host.appendChild(nx);
    }
    var c = res.counts;
    var list = section('Checks', [], (c.error + c.warn) ? (c.error + c.warn) + ' to fix, ' + c.info + ' suggestion' + (c.info === 1 ? '' : 's') + '. They come from the rules of the method of loci; ignore any that do not fit your palace.' : 'Nothing to fix.' + (c.info ? ' ' + c.info + ' suggestion' + (c.info === 1 ? '' : 's') + ' below.' : ''));
    res.issues.forEach(function (i) {
      var t = issueTarget(p, i), row = h('div', { class: 'pal-issue', 'data-sev': i.severity }, [h('span', { text: i.severity === 'error' ? '✖' : (i.severity === 'warn' ? '⚠' : 'ℹ'), 'aria-hidden': 'true' }), h('span', { class: 'pal-grow', text: i.text })]);
      if (t) { row.appendChild(D.btn('Show', { size: 'sm', title: 'Go to it', onClick: function () { ctx.select(t.id, t.tab, t.focusKey); } })); }
      if (root.PalaceAI && (i.action === 'write-images' || i.action === 'improve-images')) {
        row.appendChild(D.btn('✨ Write with AI', { size: 'sm', onClick: function () { root.PalaceAI.openImages(ctx.app, { which: i.action === 'write-images' ? 'empty' : 'weak' }); } }));
      }
      list.appendChild(row);
    });
    host.appendChild(list);

    // the life of the palace: others that compete with it, retiring it, reusing its route
    var life = h('div', {}), gone = false;
    host.appendChild(life);
    function drawLife(others) {
      if (gone) { return; }
      clear(life);
      var cur = ctx.palace(), ms = ctx.app.now(), retired = cur.status === 'retired', stc = P.stats(cur), kids = [];
      var found = others ? C.interference(cur, others) : [], reuse = C.reuseAdvice(cur, ms), retire = C.retireAdvice(cur, ms);
      if (!others) { kids.push(h('div', { class: 'pal-callout', role: 'status', text: 'The other palaces could not be read, so they were not compared with this one.' })); }
      else if (!found.length) {
        kids.push(h('div', { class: 'pal-ok', role: 'status', text: retired ? 'A retired palace no longer competes with the others.' : (others.length ? 'No other palace competes with this one.' : 'You keep no other palace yet, so nothing can compete with this one.') }));
      }
      found.forEach(function (f) {
        var row = h('div', { class: 'pal-issue', 'data-sev': f.severity }, [h('span', { text: f.severity === 'warn' ? '⚠' : 'ℹ', 'aria-hidden': 'true' }),
          h('span', { class: 'pal-grow', text: f.text + (f.examples.length ? ' For example: ' + f.examples.join(', ') + '.' : '') })]);
        row.appendChild(D.btn('Open it', { size: 'sm', title: 'Open \u201c' + f.withTitle + '\u201d', onClick: function () { ctx.app.open(f.withId, { view: 'build' }); } }));
        kids.push(row);
      });
      kids.push(h('p', { class: 'pal-small' }, [h('b', { text: retired ? 'This palace is retired. ' : 'Retire or reuse. ' }),
        retired ? 'It asks for no reviews. You can still open, walk and export it. Bring it back to start the reviews again where they stopped.'
          : (retire.suggest ? retire.text : 'When you know the material for good, retire the palace so it stops asking for reviews, or reuse its route for something new. Neither throws anything away.')]));
      if (stc.stations) { kids.push(h('p', { class: 'pal-small pal-muted', text: reuse.headline })); }
      var btns = h('div', { class: 'pal-row' });
      btns.appendChild(retired ? D.btn('↩ Bring it back', { variant: 'primary', size: 'sm', onClick: function () { ctx.setRetired(false); } })
        : D.btn('💤 Retire this palace', { variant: retire.suggest ? 'primary' : undefined, size: 'sm', onClick: function () { ctx.setRetired(true); } }));
      if (stc.stations) { btns.appendChild(D.btn('♻ Reuse the route…', { size: 'sm', title: 'Keep the places, clear the items, start fresh with new material', onClick: function () { ctx.reuse(); } })); }
      kids.push(btns);
      if (stc.items && reuse.tips.length) {
        var ul = h('ul', { class: 'pal-small pal-muted' });
        reuse.tips.forEach(function (t) { ul.appendChild(h('li', { text: t })); });
        kids.push(ul);
      }
      life.appendChild(section('Keeping palaces apart', kids, 'Two palaces that hold the same places or the same facts make their pictures fight. This compares the palace with the others you keep in this browser.'));
    }
    (function loadOthers() {
      var store = ctx.app.store && ctx.app.store(), me = ctx.palace().id;
      if (!store || !store.palaces) { drawLife([]); return; }
      store.palaces().then(function (all) {
        drawLife((all || []).filter(function (q) { return q && q.id !== me; }).map(function (q) { return { id: q.id, title: q.title, status: q.status, palace: q }; }));
      }, function () { drawLife(null); });
    }());

    function stepLabel(a) { return { build: 'Open the editor', images: 'Write pictures', walk: '🚶 Walk', review: '🧠 Review', recall: '🧠 Recall', fix: 'Show it', 'new': 'New palace', retire: '💤 Retire', unretire: '↩ Bring back', reuse: '♻ Reuse the route' }[a] || 'Go'; }
    function firstWhere(fn) { var rt = P.route(ctx.palace()); for (var i = 0; i < rt.length; i++) { if (fn(rt[i])) { return rt[i]; } } return null; }
    function doStep(s) {
      var app = ctx.app, a = s.action;
      if (a === 'walk') { app.go('walk'); return; }
      if (a === 'review') { app.go('review'); return; }
      if (a === 'recall') { app.go('review', { mode: 'free' }); return; }
      if (a === 'new') { app.go('library', { newTopic: '' }); return; }
      if (a === 'retire' || a === 'unretire') { ctx.setRetired(a === 'retire'); return; }
      if (a === 'reuse') { ctx.reuse(); return; }
      if (a === 'images') {
        var r = firstWhere(function (x) { return x.station.items.some(function (it) { return it.text.trim() && !it.image.trim(); }); });
        if (r) { var it = r.station.items.filter(function (y) { return y.text.trim() && !y.image.trim(); })[0]; ctx.select(r.station.id, 'edit', 'item:' + it.id + ':image'); }
        return;
      }
      if (a === 'fix') { var t = res.issues.length ? issueTarget(p, res.issues[0]) : null; if (t) { ctx.select(t.id, t.tab, t.focusKey); } return; }
      var e = firstWhere(function (x) { return !x.station.items.length; }) || firstWhere(function () { return true; });
      if (e) { ctx.select(e.station.id, 'edit', 'station:name'); }
    }
    return { destroy: function () { gone = true; } };
  }

  // ── plan tab: capacity, quick add, Major system ─────────────────────────────────────────────────
  function planTab(host, ctx) {
    var p0 = ctx.palace(), stats = P.stats(p0);

    // capacity
    var count = numberField('How many things must you remember?', { value: Math.max(stats.items, 30), min: 1, max: 5000 });
    var per = selectField('Items per station', [{ value: 1, label: '1 — the most reliable' }, { value: 2, label: '2 — good' }, { value: 3, label: '3 — the most that stays clear' }], p0.settings.maxPerStation > 2 ? 2 : 1);
    var room = numberField('Stations per room', { value: 7, min: 3, max: 12 });
    var out = h('div', { 'aria-live': 'polite' });
    function calc() {
      var r = L.plan(Number(count.input.value) || 0, { perStation: Number(per.select.value), perRoom: Number(room.input.value) });
      clear(out);
      out.appendChild(h('div', { class: 'pal-tiles' }, [h('div', { class: 'pal-tile' }, [h('b', { text: String(r.stations) }), h('span', { text: 'stations' })]), h('div', { class: 'pal-tile' }, [h('b', { text: String(r.rooms) }), h('span', { text: 'rooms' })]),
        h('div', { class: 'pal-tile' }, [h('b', { text: String(r.palaces) }), h('span', { text: r.palaces === 1 ? 'palace' : 'palaces' })])]));
      var ul = h('ul', { class: 'pal-small' });
      r.advice.forEach(function (a) { ul.appendChild(h('li', { text: a })); });
      out.appendChild(ul);
      var have = P.stats(ctx.palace()).stations;
      out.appendChild(h('p', { class: 'pal-muted pal-small', text: 'This palace has ' + D.plural(have, 'station') + (have >= r.stations ? ' — enough for this list.' : ', so ' + (r.stations - have) + ' more would be needed.') }));
    }
    [count.input, per.select, room.input].forEach(function (x) { x.addEventListener('input', calc); x.addEventListener('change', calc); });
    host.appendChild(section('How big a palace do you need?', [h('div', { class: 'pal-grid2' }, [count.el, per.el, room.el]), out],
      'Plan before you build: stations are cheap, blurry pictures are not. Rooms of 5–10 stations stay easy to hold in mind.'));
    calc();

    // quick add: the route
    var routeText = h('textarea', { class: 'sne-input', rows: 6, placeholder: 'Hallway:\nShoe rack\nCoat hooks\nMirror\nKitchen:\nFridge\nKettle', 'aria-label': 'Stations, one per line' });
    var routeNote = h('p', { class: 'pal-muted pal-small', 'aria-live': 'polite' });
    function parsedRoute() { return P.parseRouteLines(routeText.value); }
    function routeCount() {
      var z = parsedRoute(), n = z.reduce(function (a, x) { return a + x.stations.length; }, 0);
      routeNote.textContent = n ? n + ' station' + (n === 1 ? '' : 's') + ' in ' + z.length + ' room' + (z.length === 1 ? '' : 's') + '.' : 'Nothing to add yet.';
    }
    routeText.addEventListener('input', routeCount);
    routeCount();
    function addRoute(into) {
      var z = parsedRoute();
      if (!z.length) { ctx.app.toast('Type or paste some stations first.', 'warning'); return; }
      var r = null;
      ctx.edit(function (p) { r = appendRoute(p, z, into); return r.palace; }, 'Add stations', { version: true });
      routeText.value = '';
      routeCount();
      ctx.app.toast('Added ' + D.plural(r.stations, 'station') + (r.zones ? ' in ' + D.plural(r.zones, 'new room') : '') + (r.dropped ? ' (' + r.dropped + ' did not fit the limits)' : '') + '.', r.dropped ? 'warning' : 'success');
      ctx.redraw();
    }
    var sel = P.find(ctx.palace(), ctx.selected()), selZone = sel ? sel.zone && sel.zone.id : '';
    var routeBtns = h('div', { class: 'pal-row' }, [D.btn('Add as new rooms', { variant: 'primary', onClick: function () { addRoute(''); } }),
      selZone ? D.btn('Add to “' + (sel.zone.name || 'the selected room') + '”', { onClick: function () { addRoute(selZone); } }) : null]);
    host.appendChild(section('Paste your route', [h('div', { class: 'pal-field' }, [h('label', { text: 'One station per line. A line ending in a colon starts a new room.' }), routeText]), routeNote, routeBtns],
      'Walk through the place in your mind first, then write the spots in the order you pass them.'));

    // quick add: the items
    var itemText = h('textarea', { class: 'sne-input', rows: 6, placeholder: 'Mercury — closest to the sun\nVenus — hottest planet\nEarth', 'aria-label': 'Things to remember, one per line' });
    var perItem = selectField('Items per station', [{ value: 1, label: '1' }, { value: 2, label: '2' }, { value: 3, label: '3' }], 1);
    var how = selectField('Where', [{ value: 'fill-empty', label: 'Into the empty stations' }, { value: 'fill-up', label: 'Top up every station' }], 'fill-empty');
    var grow = h('label', { class: 'pal-row' }, [h('input', { type: 'checkbox', checked: true, id: 'pal-grow-stations' }), h('span', { text: 'Add new stations if I run out' })]);
    var itemNote = h('p', { class: 'pal-muted pal-small', 'aria-live': 'polite' });
    function itemCount() { var n = P.parseItemLines(itemText.value).length; itemNote.textContent = n ? D.plural(n, 'item') + ' to place.' : 'Nothing to place yet.'; }
    itemText.addEventListener('input', itemCount);
    itemCount();
    var placeBtn = D.btn('Place them on the route', { variant: 'primary', onClick: function () {
      var items = P.parseItemLines(itemText.value);
      if (!items.length) { ctx.app.toast('Type or paste what you want to remember first.', 'warning'); return; }
      var r = null;
      ctx.edit(function (p) { r = P.distributeItems(p, items, { mode: how.select.value, perStation: Number(perItem.select.value), createStations: grow.querySelector('input').checked }); return r.palace; }, 'Place items', { version: true });
      itemText.value = '';
      itemCount();
      ctx.app.toast('Placed ' + D.plural(r.placed, 'item') + (r.created ? ', added ' + D.plural(r.created, 'station') : '') + (r.overflow ? ', ' + r.overflow + ' left over (no free stations)' : '') + '. Now write a picture for each.', r.overflow ? 'warning' : 'success');
      ctx.redraw();
    } });
    host.appendChild(section('Paste what you want to remember', [h('div', { class: 'pal-field' }, [h('label', { text: 'One thing per line. “term — meaning” keeps both.' }), itemText]), itemNote,
      h('div', { class: 'pal-grid2' }, [perItem.el, how.el]), grow, h('div', { class: 'pal-row' }, [placeBtn])], 'Order matters: the first item goes to the first free station. You can still rearrange everything afterwards.'));

    // Major system
    var num = h('input', { type: 'text', class: 'sne-input', placeholder: 'e.g. 314159', inputmode: 'numeric', 'aria-label': 'A number to turn into pictures' });
    var word = h('input', { type: 'text', class: 'sne-input', placeholder: 'e.g. mother', 'aria-label': 'A word to turn into digits' });
    var majorOut = h('div', { 'aria-live': 'polite' }), wordOut = h('p', { class: 'pal-small', 'aria-live': 'polite' });
    function major() {
      var m = majorInfo(num.value, 2);
      clear(majorOut);
      if (!m.digits) { majorOut.appendChild(h('p', { class: 'pal-muted pal-small', text: 'Type a number to see its sounds and some words you can picture.' })); return; }
      majorOut.appendChild(h('p', { class: 'pal-small' }, [h('b', { text: 'Sounds: ' }), h('span', { text: m.sounds.map(function (s, i) { return m.digits.charAt(i) + ' = ' + s; }).join('   ') })]));
      majorOut.appendChild(h('p', { class: 'pal-small' }, [h('b', { text: 'Pegs (two digits at a time): ' }), h('span', { text: m.pegs.map(function (x) { return x.digits + ' ' + x.word; }).join(' → ') })]));
      var selNow = P.find(ctx.palace(), ctx.selected());
      if (selNow && selNow.type === 'station') {
        majorOut.appendChild(D.btn('Add as an item at “' + (selNow.station.name || 'this station') + '”', { size: 'sm', onClick: function () {
          var id = P.uid('i');
          ctx.edit(function (p) { return P.addItem(p, selNow.station.id, { id: id, kind: 'number', text: m.digits, detail: m.pegs.map(function (x) { return x.word; }).join(' → ') }); }, 'Add a number item');
          ctx.select(selNow.station.id, 'edit', 'item:' + id + ':image');
        } }));
      }
    }
    num.addEventListener('input', major);
    word.addEventListener('input', function () { var d = L.majorDigits(word.value); wordOut.textContent = word.value.trim() ? (d ? '“' + word.value.trim() + '” sounds like the digits ' + d + '. Check the SOUND, not the spelling.' : 'No consonant sounds found.') : ''; });
    major();
    var table = h('table', { class: 'sne-table' }, [h('thead', {}, [h('tr', {}, [h('th', { text: 'Digit' }), h('th', { text: 'Sounds' }), h('th', { text: 'Hook word' })])]),
      h('tbody', {}, L.MAJOR_SOUNDS.map(function (s, i) { return h('tr', {}, [h('td', { text: String(i) }), h('td', { text: s }), h('td', { text: L.MAJOR_SINGLE[i] })]); }))]);
    host.appendChild(section('Numbers as pictures: the Major system', [h('div', { class: 'pal-grid2' }, [h('div', { class: 'pal-field' }, [h('label', { text: 'Number → words' }), num]), h('div', { class: 'pal-field' }, [h('label', { text: 'Word → digits' }), word])]), majorOut, wordOut,
      h('details', {}, [h('summary', { text: 'The sound table' }), table])],
      'Each digit is a consonant sound. Fill in vowels to make a word you can see, so 314 becomes “mother” or “meter”.'));
    return { destroy: function () { /* nothing to release */ } };
  }

  // ── history tab ─────────────────────────────────────────────────────────────────────────────────
  function historyTab(host, ctx) {
    var app = ctx.app, list = h('div', { 'aria-live': 'polite' });
    var bar = h('div', { class: 'pal-row', style: { marginBottom: 'var(--sne-space-3)' } }, [
      D.btn('★ Save a named version', { variant: 'primary', onClick: function () {
        D.ask({ title: 'Save a version', label: 'Name', placeholder: 'e.g. Before the exam rewrite', okLabel: 'Save' }).then(function (name) { if (name && name.trim()) { app.takeVersion(ctx.palace(), { label: name.trim(), named: true, reason: 'Named version' }).then(function () { app.toast('Version saved.', 'success'); }); } });
      } }),
      D.btn('↶ Undo', { size: 'sm', disabled: !app.canUndo(), title: app.undoLabel() ? 'Undo: ' + app.undoLabel() : 'Nothing to undo', onClick: function () { app.undo(); } }),
      D.btn('↷ Redo', { size: 'sm', disabled: !app.canRedo(), title: app.redoLabel() ? 'Redo: ' + app.redoLabel() : 'Nothing to redo', onClick: function () { app.redo(); } })]);
    host.appendChild(h('div', { class: 'pal-card' }, [h('h3', { class: 'pal-h2', text: 'Versions' }), h('p', { class: 'pal-muted pal-small', text: 'A copy is kept automatically every ten minutes of editing and before big changes (AI, import, restore). The newest 15 automatic copies are kept; starred ones stay until you delete them.' }), bar, list]));
    function draw(vs) {
      clear(list);
      if (!vs.length) { list.appendChild(h('div', { class: 'pal-empty', text: 'No saved versions yet.' })); return; }
      var cur = ctx.palace(), now = app.now();
      vs.forEach(function (v) {
        var row = h('div', { class: 'pal-item' }, [h('div', { class: 'pal-item-head' }, [h('span', { class: 'pal-chip', 'data-kind': v.named ? 'good' : null, text: v.named ? '★ named' : 'automatic' }), h('b', { class: 'pal-grow', text: versionText(v, now) })]),
          h('div', { class: 'pal-small pal-muted', text: D.plural(v.stations, 'station') + ' · ' + D.plural(v.items, 'item') })]);
        var diff = h('div', { class: 'pal-small pal-muted' });
        row.appendChild(diff);
        var acts = h('div', { class: 'pal-actions' }, [
          D.btn('Compare', { size: 'sm', onClick: function () {
            app.store().getVersion(v.vid).then(function (rec) {
              if (!rec) { return; }
              var d = compareVersions(cur, P.normalize(rec.palace, { notes: [] }));
              var bits = [];
              if (d.added.length) { bits.push(D.plural(d.added.length, 'station') + ' added since'); }
              if (d.removed.length) { bits.push(D.plural(d.removed.length, 'station') + ' removed since'); }
              if (d.itemsAdded) { bits.push(D.plural(d.itemsAdded, 'item') + ' added'); }
              if (d.itemsRemoved) { bits.push(D.plural(d.itemsRemoved, 'item') + ' removed'); }
              if (d.itemsChanged) { bits.push(D.plural(d.itemsChanged, 'item') + ' edited'); }
              diff.textContent = bits.length ? 'Since this version: ' + bits.join(', ') + '.' : 'No difference in stations and items.';
            });
          } }),
          D.btn('Restore', { size: 'sm', onClick: function () {
            app.confirm('Restore this version? The palace as it is now is saved as a version first, and your review progress is kept for stations that still exist.', { okLabel: 'Restore', title: 'Restore a version' }).then(function (ok) {
              if (!ok) { return; }
              app.store().getVersion(v.vid).then(function (rec) {
                if (!rec) { app.toast('That version could not be found.', 'warning'); return; }
                var now2 = ctx.palace(), back = keepProgress(P.normalize(rec.palace, { notes: [] }), now2);
                back = Object.assign({}, back, { id: now2.id });
                app.replace(back, { label: 'Restore a version', version: 'Before restoring a version' });
                app.toast('Version restored. Undo brings the previous state back.', 'success');
              });
            });
          } }),
          D.btn('Delete', { size: 'sm', variant: 'danger', onClick: function () { app.confirm('Delete this saved version?', { okLabel: 'Delete', danger: true }).then(function (ok) { if (ok) { app.store().removeVersion(v.vid).then(load); } }); } })]);
        row.appendChild(acts);
        list.appendChild(row);
      });
    }
    function load() { app.versions().then(draw, function () { clear(list); list.appendChild(h('div', { class: 'pal-empty', text: 'Versions could not be read.' })); }); }
    load();
    var off = app.onChange(function (ev) { if (ev.kind === 'versions') { load(); } });
    return { destroy: off };
  }

  return { mapTab: mapTab, checkTab: checkTab, planTab: planTab, historyTab: historyTab,
    appendRoute: appendRoute, issueTarget: issueTarget, compareVersions: compareVersions, keepProgress: keepProgress, versionText: versionText, majorInfo: majorInfo };
}));
