/*
 * 🏛 Memory palace — progress (browser). Classic script (window.PalaceProgress), also module.exports for the pure parts.
 * Reads one palace's review schedule and practice statistics and shows what they mean: where every station stands, what the schedule
 * asks for in the coming days, how regularly you practise, which stations keep slipping and what to do next.
 * It writes nothing itself: its buttons hand over to the walk, the review, the editor and the library. Text goes in with textContent only. Own code.
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, P = root.SNEPalace, L = root.SNEPalaceLearn, K = root.SNEPalaceCoach;
  var h = D.h, clear = D.clear;

  var FORECAST_DAYS = [7, 14, 30];
  var HEAT_WEEKS = [13, 26, 52];
  var DOWS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var SORTS = [
    { id: 'route', label: 'Route order', title: 'Station 1 first, the way you walk it.' },
    { id: 'weakest', label: 'Weakest first', title: 'The stations that are least firmly learned come first.' },
    { id: 'due', label: 'Due first', title: 'The stations the schedule wants soonest come first.' }
  ];
  var STATE_TEXT = { 'new': 'New', learning: 'Learning', due: 'Due', young: 'Young', mature: 'Mature' };
  var STATE_KIND = { 'new': 'info', learning: 'warn', due: 'due', young: 'good', mature: 'good' };
  var STATE_RANK = { due: 0, learning: 1, young: 2, mature: 3, 'new': 4 };
  var STEP_LABELS = { build: 'Open the editor', images: 'Write pictures', walk: '🚶 Walk', review: '🧠 Review', recall: '🧠 Recall', fix: 'Show it', 'new': 'New palace', retire: '💤 Retire', unretire: '↩ Bring back', reuse: '♻ Reuse the route' };

  // ── small helpers ───────────────────────────────────────────────────────────────────────────────
  function clamp(n, lo, hi) { n = Math.round(Number(n)); if (!isFinite(n)) { n = lo; } return Math.max(lo, Math.min(hi, n)); }
  function oneOf(list, v, def) { v = Number(v); return list.indexOf(v) >= 0 ? v : def; }
  function sortId(v) { for (var i = 0; i < SORTS.length; i++) { if (SORTS[i].id === v) { return v; } } return 'route'; }
  function pct(a, b) { return b > 0 ? Math.round(a / b * 100) : 0; }
  function dueMs(srs) { var t = srs && srs.due ? Date.parse(srs.due) : NaN; return isFinite(t) ? t : 0; }
  function median(list) {
    var v = list.slice().sort(function (a, b) { return a - b; });
    if (!v.length) { return 0; }
    var m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2);
  }
  function durText(ms) { var s = Math.round(ms / 1000); return s < 90 ? Math.max(1, s) + ' s' : D.mmss(s) + ' min'; }
  function stationLabel(s, n) { return s.name && s.name.trim() ? s.name : 'Station ' + n; }
  function zoneLabel(z, i) { return z.name && z.name.trim() ? z.name : 'Room ' + (i + 1); }
  function withItems(p) { return P.route(p).filter(function (r) { return r.station.items.length; }); }

  /** A length of time in days, the way people say it: "10 min", "1 day", "3 days", "1 week", "2 months". */
  function intervalLabel(days) {
    if (!(days > 0)) { return '0 days'; }
    if (days < 1) {
      var mins = Math.max(1, Math.round(days * 1440));
      return mins < 60 ? mins + ' min' : D.plural(Math.round(mins / 60), 'hour');
    }
    if (days < 7) { return D.plural(Math.round(days), 'day'); }
    if (days < 30) { return D.plural(Math.round(days / 7), 'week'); }
    if (days < 365) { return D.plural(Math.round(days / 30), 'month'); }
    return D.plural(Math.round(days / 365 * 10) / 10, 'year');
  }

  /** Calendar facts of a YYYY-MM-DD key (the key is already a local day, so no time zone is involved). → null when it is not a key. */
  function dayInfo(key) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!m) { return null; }
    var dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])), dow = dt.getUTCDay();
    return { key: key, year: +m[1], month: +m[2], dom: +m[3], dow: dow, dowName: DOWS[dow], monthName: MONTHS[+m[2] - 1], label: DOWS[dow] + ' ' + (+m[3]) + ' ' + MONTHS[+m[2] - 1] };
  }
  /** Monday = 0 … Sunday = 6. */
  function mondayIndex(dow) { return (dow + 6) % 7; }

  // ── numbers from the palace (pure) ──────────────────────────────────────────────────────────────
  /** Answers given, right ones and the number of days with practice, from the palace's practice days. */
  function answerTotals(stats) {
    var days = stats && stats.days ? stats.days : {}, out = { n: 0, ok: 0, days: 0, first: '', last: '' };
    Object.keys(days).sort().forEach(function (k) {
      var d = days[k];
      if (!d || !(d.n > 0)) { return; }
      out.n += d.n;
      out.ok += Math.min(d.ok, d.n);
      out.days++;
      if (!out.first) { out.first = k; }
      out.last = k;
    });
    return out;
  }
  /** Every station's logged answers, oldest first. */
  function allLog(p) {
    var all = [];
    P.route(p).forEach(function (r) { ((r.station.srs && r.station.srs.log) || []).forEach(function (e) { all.push(e); }); });
    all.sort(function (a, b) { return a.at < b.at ? -1 : (a.at > b.at ? 1 : 0); });
    return all;
  }
  /** The typical time of one answer in milliseconds (0 when none was timed). */
  function medianMs(p) { return median(allLog(p).map(function (e) { return e.ms; }).filter(function (x) { return x > 0; })); }
  /** How the logged answers went: again | hard | good | easy and the total. */
  function gradeTotals(p) {
    var out = { again: 0, hard: 0, good: 0, easy: 0, n: 0 };
    allLog(p).forEach(function (e) { if (typeof out[e.grade] === 'number' && e.grade !== 'n') { out[e.grade]++; out.n++; } });
    return out;
  }
  function modeLabel(id) {
    for (var i = 0; i < L.MODES.length; i++) { if (L.MODES[i].id === id) { return L.MODES[i].label; } }
    return id || 'Not recorded';
  }
  /** Answers per drill. → [{id, label, n, ok, pct, medianMs}] (most used first). */
  function drillStats(p) {
    var by = {}, order = [];
    allLog(p).forEach(function (e) {
      var id = e.drill || '';
      if (!by[id]) { by[id] = { id: id, label: modeLabel(id), n: 0, ok: 0, ms: [] }; order.push(id); }
      var b = by[id];
      b.n++;
      if (e.grade === 'good' || e.grade === 'easy') { b.ok++; }
      if (e.ms > 0) { b.ms.push(e.ms); }
    });
    return order.map(function (id) { var b = by[id]; return { id: id, label: b.label, n: b.n, ok: b.ok, pct: pct(b.ok, b.n), medianMs: median(b.ms) }; })
      .sort(function (a, b) { return b.n - a.n || (a.label < b.label ? -1 : (a.label > b.label ? 1 : 0)); });
  }
  /** The review ladder: how many stations sit on each rung (and how many of those are due), plus the ones not started. */
  function ladder(p, ms) {
    var rungs = L.STAGES.map(function (d, i) { return { stage: i, days: d, label: intervalLabel(d), n: 0, due: 0 }; });
    var out = { rungs: rungs, fresh: 0, total: 0, max: 0 };
    withItems(p).forEach(function (r) {
      var s = r.station.srs || P.newSrs();
      out.total++;
      if (!s.reps && !s.due) { out.fresh++; return; }
      var rung = rungs[Math.max(0, Math.min(rungs.length - 1, s.stage | 0))];
      rung.n++;
      if (L.state(s, ms) === 'due') { rung.due++; }
    });
    rungs.forEach(function (r) { if (r.n > out.max) { out.max = r.n; } });
    return out;
  }
  /** The next time a station falls due after `ms`. → {at, station, index} | null */
  function nextDue(p, ms) {
    var best = null;
    withItems(p).forEach(function (r) {
      var d = dueMs(r.station.srs);
      if (d && d > ms && (!best || d < best.at)) { best = { at: d, station: r.station, index: r.index }; }
    });
    return best;
  }

  /**
   * The review forecast as bars: how many stations fall due on each of the next days (already overdue ones count as today).
   * → {days, bars: [{day, n, today, name, title, short, v}], max, total, dueNow}
   */
  function forecastBars(p, ms, days) {
    var n = oneOf(FORECAST_DAYS, days, 14), list = L.forecast(p, ms, n), dueNow = L.counts(p, ms).due, max = 0, total = 0;
    list.forEach(function (f) { total += f.n; if (f.n > max) { max = f.n; } });
    var bars = list.map(function (f, i) {
      var info = dayInfo(f.day), name = i === 0 ? 'Today' : (i === 1 ? 'Tomorrow' : info.label);
      var title = name + ': ' + (f.n ? D.plural(f.n, 'station') + (f.n === 1 ? ' falls' : ' fall') + ' due' : 'nothing falls due');
      if (i === 0 && dueNow) { title += ' (' + dueNow + ' already waiting)'; }
      return { day: f.day, n: f.n, today: i === 0, name: name, title: title, short: i === 0 ? 'Today' : (n <= 7 ? info.dowName : String(info.dom)), v: max ? Math.round(f.n / max * 86) : 0 };
    });
    return { days: n, bars: bars, max: max, total: total, dueNow: dueNow };
  }
  function forecastText(fc) {
    if (!fc.total) { return 'Nothing falls due in the next ' + fc.days + ' days.'; }
    var busy = null;
    fc.bars.forEach(function (b) { if (!busy && b.n === fc.max) { busy = b; } });
    return D.plural(fc.total, 'station') + (fc.total === 1 ? ' falls' : ' fall') + ' due in the next ' + fc.days + ' days' + (fc.dueNow ? ', ' + fc.dueNow + ' of them already waiting' : '') + '. Busiest: ' + busy.name + ' with ' + busy.n + '.';
  }
  function forecastAria(fc) { return 'Stations falling due per day: ' + fc.bars.map(function (b) { return b.name + ' ' + b.n; }).join(', ') + '.'; }

  /** Colour level 0–4 of a practice day relative to the busiest day. */
  function heatLevel(n, max) { return n > 0 && max > 0 ? Math.min(4, Math.max(1, Math.ceil(4 * n / max))) : 0; }
  /**
   * The practice calendar: `weeks` columns of seven days (Monday first, oldest week first), ending with the week of today.
   * → {weeks, cells: [{day, n, ok, level, future, title}] (week by week), max, total, active, from, to}
   */
  function heatCells(stats, ms, weeks) {
    var w = oneOf(HEAT_WEEKS, weeks, 26), today = L.dayKey(ms), ti = dayInfo(today);
    var monday = L.addDays(today, -mondayIndex(ti.dow)), start = L.addDays(monday, -(w - 1) * 7);
    var days = stats && stats.days ? stats.days : {}, cells = [], max = 0, total = 0, active = 0, i, key, d;
    for (i = 0; i < w * 7; i++) {
      key = L.addDays(start, i);
      d = days[key];
      var n = d && d.n > 0 ? d.n : 0, ok = d && n ? Math.min(d.ok, n) : 0, future = key > today;
      if (!future) { if (n > max) { max = n; } total += n; if (n) { active++; } }
      cells.push({ day: key, n: n, ok: ok, level: 0, future: future, title: '' });
    }
    cells.forEach(function (c) {
      if (c.future) { return; }
      c.level = heatLevel(c.n, max);
      var info = dayInfo(c.day);
      c.title = info.label + (info.year !== ti.year ? ' ' + info.year : '') + ': ' + (c.n ? D.plural(c.n, 'answer') + ', ' + c.ok + ' right' : 'no practice');
    });
    return { weeks: w, cells: cells, max: max, total: total, active: active, from: start, to: today };
  }

  /** The room-by-room picture: mastery averaged over the stations that hold items. → [{id, name, stations, mastery, due, fresh}] */
  function zoneRows(p, ms) {
    var mast = L.mastery(p, ms).stations, out = [];
    (p.zones || []).forEach(function (z, zi) {
      var n = 0, sum = 0, due = 0, fresh = 0;
      z.stations.forEach(function (s) {
        if (!s.items.length) { return; }
        n++;
        sum += mast[s.id] || 0;
        var st = L.state(s.srs, ms);
        if (st === 'due') { due++; } else if (st === 'new') { fresh++; }
      });
      if (n) { out.push({ id: z.id, name: zoneLabel(z, zi), stations: n, mastery: Math.round(sum / n), due: due, fresh: fresh }); }
    });
    return out;
  }
  /** One row per station that holds items, sorted by `sort` (route | weakest | due). */
  function stationRows(p, ms, sort) {
    var mast = L.mastery(p, ms).stations;
    var rows = withItems(p).map(function (r) {
      var s = r.station.srs || P.newSrs();
      return { id: r.station.id, index: r.index, name: stationLabel(r.station, r.index), zone: zoneLabel(r.zone, r.zoneIndex), items: r.station.items.length,
        state: L.state(s, ms), mastery: mast[r.station.id] || 0, due: dueMs(s), lapses: s.lapses || 0, reps: s.reps || 0 };
    });
    var key = sortId(sort);
    if (key === 'weakest') {
      rows.sort(function (a, b) { return a.mastery - b.mastery || STATE_RANK[a.state] - STATE_RANK[b.state] || a.index - b.index; });
    } else if (key === 'due') {
      rows.sort(function (a, b) {
        var ra = STATE_RANK[a.state] === 4 ? 2 : (a.state === 'due' ? 0 : 1), rb = STATE_RANK[b.state] === 4 ? 2 : (b.state === 'due' ? 0 : 1);
        return ra - rb || (ra === 2 ? 0 : a.due - b.due) || a.index - b.index;
      });
    } else {
      rows.sort(function (a, b) { return a.index - b.index; });
    }
    return rows;
  }
  /**
   * Stations that keep slipping: missed twice or more, or answered three times and still on the first rungs.
   * → [{id, index, name, zone, lapses, mastery, reason, itemIds, score}] (worst first, at most `limit`)
   */
  function weakStations(p, ms, limit) {
    var mast = L.mastery(p, ms).stations, out = [];
    withItems(p).forEach(function (r) {
      var s = r.station.srs;
      if (!s || !s.reps) { return; }
      var recent = s.log.slice(-4), misses = recent.filter(function (e) { return e.grade === 'again'; }).length;
      var stuck = s.reps >= 3 && s.stage <= 1, reason = '';
      if (s.lapses >= 2) {
        reason = recent.length >= 3 && misses >= 2 ? 'slipped ' + misses + ' of its last ' + recent.length + ' answers' : 'missed ' + D.plural(s.lapses, 'time');
      } else if (stuck) {
        reason = 'answered ' + s.reps + ' times and is still on the first rungs';
      } else { return; }
      out.push({ id: r.station.id, index: r.index, name: stationLabel(r.station, r.index), zone: zoneLabel(r.zone, r.zoneIndex), lapses: s.lapses, mastery: mast[r.station.id] || 0, reason: reason,
        itemIds: r.station.items.map(function (it) { return it.id; }), score: s.lapses * 10 + misses * 5 + (stuck ? 8 : 0) + (100 - (mast[r.station.id] || 0)) / 10 });
    });
    out.sort(function (a, b) { return b.score - a.score || a.index - b.index; });
    return out.slice(0, Math.max(0, limit == null ? 6 : limit));
  }

  /** Everything the tiles show. */
  function summarize(p, ms) {
    var st = p.stats || P.normStats(null), a = answerTotals(st), m = L.mastery(p, ms);
    return { counts: L.counts(p, ms), mastery: m.palace, retention: L.retention(p, 200), streak: L.streak(st, ms), sessions: st.sessions, walks: st.walks,
      lastSession: st.lastSession, lastWalk: st.lastWalk, answers: a.n, right: a.ok, accuracy: a.n ? pct(a.ok, a.n) : null, activeDays: a.days, firstDay: a.first, medianMs: medianMs(p) };
  }
  /** A plain-text summary to copy. */
  function toText(p, ms) {
    var s = summarize(p, ms), c = s.counts, lines = [];
    lines.push('Progress: ' + p.title + (p.status === 'retired' ? ' (retired)' : ''));
    lines.push('Stations with items: ' + c.total + ' (' + c.due + ' due, ' + c['new'] + ' new, ' + c.learning + ' learning, ' + c.young + ' young, ' + c.mature + ' mature)');
    lines.push('Mastery: ' + s.mastery + '%' + (s.retention == null ? '' : ', retention: ' + s.retention + '% of the last answers good or easy'));
    lines.push('Practice: ' + D.plural(s.answers, 'answer') + (s.answers ? ' (' + s.accuracy + '% right)' : '') + ' on ' + D.plural(s.activeDays, 'day') + '; streak ' + s.streak.current + ' (best ' + s.streak.best + ')');
    lines.push('Walks: ' + s.walks + (s.lastWalk ? ' (last ' + D.rel(Date.parse(s.lastWalk), ms) + ')' : '') + '; sessions: ' + s.sessions + (s.lastSession ? ' (last ' + D.rel(Date.parse(s.lastSession), ms) + ')' : ''));
    var nd = nextDue(p, ms);
    lines.push(c.due ? c.due + ' due now.' : (nd ? 'Next station falls due ' + D.rel(nd.at, ms) + '.' : 'Nothing is scheduled yet.'));
    var weak = weakStations(p, ms, 5);
    if (weak.length) {
      lines.push('Needs attention:');
      weak.forEach(function (w) { lines.push('- Station ' + w.index + ' ' + w.name + ': ' + w.reason); });
    }
    return lines.join('\n') + '\n';
  }

  // ── small UI pieces ─────────────────────────────────────────────────────────────────────────────
  function meter(v, label, level) {
    var n = Math.max(0, Math.min(100, Math.round(v)));
    return h('div', { class: 'pal-meter', role: 'img', 'aria-label': label || n + '%', 'data-level': level || K.levelOf(n), style: { '--v': String(n) } }, [h('i')]);
  }
  function card(title, kids, hint, id) {
    return h('section', { class: 'pal-card', id: id }, [h('h3', { class: 'pal-h2', text: title }), hint ? h('p', { class: 'pal-muted pal-small', text: hint }) : null].concat(kids));
  }
  function tile(kind, value, label, title) { return h('div', { class: 'pal-tile', 'data-kind': kind, title: title }, [h('b', { text: String(value) }), h('span', { text: label })]); }
  /** A row of toggle buttons that keeps its own focus: choosing one only flips aria-pressed. */
  function segmented(items, value, onPick, label, idPrefix) {
    var el = h('div', { class: 'pal-row', role: 'group', 'aria-label': label }), btns = {};
    function set(v) { Object.keys(btns).forEach(function (k) { btns[k].setAttribute('aria-pressed', String(k === String(v))); }); }
    items.forEach(function (it) {
      var b = D.btn(it.label, { size: 'sm', pressed: it.id === value, id: idPrefix + it.id, title: it.title, onClick: function () { set(it.id); onPick(it.id); } });
      b.setAttribute('data-value', String(it.id));
      btns[it.id] = b;
      el.appendChild(b);
    });
    return { el: el, set: set };
  }
  function copyText(app, text) {
    var nav = root.navigator;
    if (nav && nav.clipboard && nav.clipboard.writeText) {
      nav.clipboard.writeText(text).then(function () { app.toast('The summary is on the clipboard.', 'success'); }, function () { app.toast('This page may not use the clipboard. Select the numbers and copy them by hand.', 'warning'); });
    } else { app.toast('The clipboard is not available here.', 'warning'); }
  }

  // ── what the buttons do ─────────────────────────────────────────────────────────────────────────
  function setRetired(app, p, on) {
    if (root.PalaceLibrary && root.PalaceLibrary.setRetired) { return root.PalaceLibrary.setRetired(app, p.id, on); }
    app.update(on ? P.retire(p) : P.unretire(p), { label: on ? 'Retire palace' : 'Bring palace back', structural: true });
    return Promise.resolve(true);
  }
  function reuseRoute(app, p) { if (root.PalaceLibrary && root.PalaceLibrary.reuse) { return root.PalaceLibrary.reuse(app, p.id, {}); } return Promise.resolve(false); }
  /** The first item with words and no picture, as {station, item} (null when every item has one). */
  function firstWithoutImage(p) {
    var rt = P.route(p);
    for (var i = 0; i < rt.length; i++) {
      for (var k = 0; k < rt[i].station.items.length; k++) {
        var it = rt[i].station.items[k];
        if (String(it.text || '').trim() && !String(it.image || '').trim()) { return { station: rt[i].station, item: it }; }
      }
    }
    return null;
  }
  /** One of the coach's next steps. */
  function runStep(app, step) {
    var p = app.palace(), a = step.action;
    if (!p) { return; }
    if (a === 'walk') { app.go('walk'); return; }
    if (a === 'review') { app.go('review', { source: 'due' }); return; }
    if (a === 'recall') { app.go('review', { mode: 'free' }); return; }
    if (a === 'new') { app.go('library', { newTopic: '' }); return; }
    if (a === 'retire' || a === 'unretire') { setRetired(app, p, a === 'retire'); return; }
    if (a === 'reuse') { reuseRoute(app, p); return; }
    if (a === 'images') {
      var f = firstWithoutImage(p);
      app.go('build', f ? { select: f.station.id, tab: 'edit', focus: 'item:' + f.item.id + ':image' } : {});
      return;
    }
    if (a === 'fix') { app.go('build', { tab: 'check' }); return; }
    app.go('build');
  }

  // ── the view ────────────────────────────────────────────────────────────────────────────────────
  /** render(host, app, opts) → {destroy, redraw}. */
  function render(host, app, opts) {
    opts = opts || {};
    var W = { dead: false };
    var wrap = h('div', { class: 'pal-prog', 'data-view': 'progress' });
    host.appendChild(wrap);
    var offChange = null;

    function bringBack() { var p = app.palace(); if (p) { setRetired(app, p, false); } }

    function header(p, sum, canPractise) {
      var c = sum.counts, retired = p.status === 'retired', btns = [];
      if (canPractise && !retired) {
        btns.push(D.btn(c.due ? '🧠 Review ' + c.due + ' due' : '🧠 Review', { variant: c.due ? 'primary' : undefined, id: 'pal-prog-review', title: c.due ? 'Start the review with what is due' : 'Open the review', onClick: function () { app.go('review', { source: 'due', autostart: c.due > 0 }); } }));
      }
      if (canPractise) { btns.push(D.btn('🚶 Walk', { id: 'pal-prog-walk', title: 'Walk the route', onClick: function () { app.go('walk'); } })); }
      btns.push(D.btn('📋 Copy summary', { id: 'pal-prog-copy', title: 'Copy these numbers as text', onClick: function () { var q = app.palace(); if (q) { copyText(app, toText(q, app.now())); } } }));
      var sub = '\u201c' + p.title + '\u201d' + (canPractise ? ' — ' + D.plural(c.total, 'station') + ' to learn.' : '.') + ' Everything here is read from this palace\u2019s own review schedule; nothing on this page changes it.';
      return h('div', { class: 'pal-row', style: { justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 'var(--sne-space-3)' } }, [
        h('div', { class: 'pal-grow' }, [h('h2', { class: 'pal-h', text: 'Progress' }), h('p', { class: 'pal-muted', style: { margin: '0' }, text: sub })]),
        h('div', { class: 'pal-row' }, btns)]);
    }
    function retiredNote() {
      return h('div', { class: 'pal-callout', role: 'status', id: 'pal-prog-retired' }, [h('b', { text: '💤 Retired. ' }),
        'The schedule is paused, so no review is asked for; the numbers below are where it stopped. Bring the palace back to continue where you left off. ',
        D.btn('Bring it back', { size: 'sm', variant: 'primary', id: 'pal-prog-unretire', onClick: bringBack })]);
    }
    function emptyState() {
      return h('div', { class: 'pal-empty', id: 'pal-prog-empty' }, [h('h3', { class: 'pal-h', text: 'Nothing to measure yet' }),
        h('p', { text: 'Progress appears once stations hold items. Place a few items at stations in the editor, give each a vivid picture, walk the route once, and then start reviewing.' }),
        D.btn('Open the editor', { variant: 'primary', id: 'pal-prog-editor', onClick: function () { app.go('build'); } })]);
    }
    function tiles(sum, retired) {
      var c = sum.counts;
      return h('div', { class: 'pal-tiles', id: 'pal-prog-tiles' }, [
        tile('due', c.due, retired ? 'overdue (paused)' : 'due now', 'The schedule says it is time to review these stations.'),
        tile('new', c['new'], 'not learned yet', 'Stations that were never reviewed. They enter the schedule with their first review.'),
        tile('learning', c.learning, 'learning', 'Reviewed, and the next review is less than a day away.'),
        tile('young', c.young, 'young', 'The next review is one to three weeks away.'),
        tile('mature', c.mature, 'mature', 'Reviews are three weeks or more apart: these hold.'),
        tile('total', c.total, 'stations with items', 'Only stations that hold at least one item are scheduled.')]);
    }
    function stepsCard(p, steps) {
      var kids = steps.map(function (s) {
        return h('div', { class: 'pal-next', 'data-step': s.id }, [h('div', { class: 'pal-grow' }, [h('b', { text: s.title }), h('span', { class: 'pal-muted', text: s.text })]),
          D.btn(STEP_LABELS[s.action] || 'Go', { variant: 'primary', size: 'sm', onClick: function () { runStep(app, s); } })]);
      });
      return card('What to do next', kids, null, 'pal-prog-steps');
    }
    function statsCard(p, sum) {
      var now = app.now(), s = sum, nd = nextDue(p, now);
      var items = [
        tile('mastery', s.mastery + '%', 'mastery', 'How firmly the stations are learned. It grows with every rung of the schedule and drops while a station is overdue.'),
        tile('retention', s.retention == null ? '–' : s.retention + '%', 'retention', 'The share of your last 200 answers that were good or easy. Under 80% usually means the pictures are weak or the reviews come too late.'),
        tile('streak', s.streak.current, 'day streak (best ' + s.streak.best + ')', 'Days in a row with at least one answer. The streak stays alive until the end of the day after your last practice.'),
        tile('answers', s.answers, 'answers' + (s.answers ? ' (' + s.accuracy + '% right)' : ''), 'Every answer given in a review or a blank-page drill, on ' + D.plural(s.activeDays, 'day') + '.'),
        tile('walks', s.walks, 'walks' + (s.lastWalk ? ', last ' + D.rel(Date.parse(s.lastWalk), now) : ''), 'Walks fix the route and the pictures; reviews make them last.'),
        tile('sessions', s.sessions, 'sessions' + (s.lastSession ? ', last ' + D.rel(Date.parse(s.lastSession), now) : ''), 'A session is one walk or one review that was finished.')];
      if (s.medianMs) { items.push(tile('time', durText(s.medianMs), 'typical answer', 'The median time you take for one answer. Answers that get slower often mean the picture is fading.')); }
      var line = s.counts.due ? s.counts.due + (s.counts.due === 1 ? ' station is' : ' stations are') + ' waiting for a review now.'
        : (nd ? 'Nothing is due. The next station falls due ' + D.rel(nd.at, now) + '.' : 'Nothing is scheduled yet: the first review of a station starts its schedule.');
      return card('How it is going', [h('div', { class: 'pal-stats' }, items), h('p', { class: 'pal-muted pal-small', style: { marginBottom: '0' }, text: line })], null, 'pal-prog-stats');
    }
    function attentionCard(p, ms) {
      var weak = weakStations(p, ms, 6), kids = [];
      if (!weak.length) {
        kids.push(h('div', { class: 'pal-ok', role: 'status', text: 'No station keeps slipping. Stations that are missed twice or more, or stay on the first rungs after three answers, would show up here.' }));
      }
      weak.forEach(function (w) {
        var row = h('div', { class: 'pal-issue', 'data-sev': 'warn', 'data-station': w.id }, [h('span', { text: '⚠', 'aria-hidden': 'true' }),
          h('span', { class: 'pal-grow', text: 'Station ' + w.index + ': ' + w.name + ' (' + w.zone + ') — ' + w.reason + ', ' + w.mastery + '% learned.' })]);
        row.appendChild(D.btn('Strengthen the picture', { size: 'sm', title: 'Open this station in the editor', onClick: function () { app.go('build', { select: w.id, tab: 'edit' }); } }));
        row.appendChild(D.btn('Walk from here', { size: 'sm', onClick: function () { app.go('walk', { from: w.id }); } }));
        kids.push(row);
      });
      if (weak.length) {
        kids.push(h('p', { class: 'pal-small pal-muted', text: 'A station that keeps slipping usually holds a weak picture. Make it bigger, move it, add a smell, a sound or a feeling, and keep one or two items per station.' }));
        if (root.PalaceAI && root.PalaceAI.openImages) {
          var ids = [];
          weak.forEach(function (w) { ids = ids.concat(w.itemIds); });
          kids.push(D.btn('✨ Write stronger pictures', { size: 'sm', id: 'pal-prog-ai', onClick: function () { root.PalaceAI.openImages(app, { ids: ids }); } }));
        }
      }
      return card('Needs attention', kids, null, 'pal-prog-weak');
    }
    function forecastCard(p) {
      var days = oneOf(FORECAST_DAYS, app.pref('progressDays', 14), 14), body = h('div', { id: 'pal-prog-forecast-body' });
      var seg = segmented(FORECAST_DAYS.map(function (d) { return { id: d, label: d + ' days', title: 'Look ' + d + ' days ahead' }; }), days, function (d) { app.setPref({ progressDays: d }); paint(d); }, 'Days to look ahead', 'pal-prog-days-');
      function paint(d) {
        var q = app.palace();
        clear(body);
        if (!q) { return; }
        var fc = forecastBars(q, app.now(), d);
        body.appendChild(h('div', { class: 'pal-bars', id: 'pal-prog-forecast', role: 'img', 'aria-label': forecastAria(fc) }, fc.bars.map(function (b) {
          return h('div', { class: 'pal-bar', 'data-today': b.today ? 'true' : 'false', 'data-n': String(b.n), title: b.title }, [h('span', { text: b.n ? String(b.n) : '' }), h('i', { style: { '--v': String(b.v) } })]);
        })));
        body.appendChild(h('div', { class: 'pal-bar-lab', 'aria-hidden': 'true' }, fc.bars.map(function (b) { return h('span', { text: b.short }); })));
        body.appendChild(h('p', { class: 'pal-muted pal-small', id: 'pal-prog-forecast-text', text: forecastText(fc) }));
      }
      paint(days);
      return card('Reviews coming up', [h('div', { class: 'pal-row', style: { justifyContent: 'flex-end', marginBottom: 'var(--sne-space-2)' } }, [seg.el]), body],
        'Every station has its own schedule. The bars show how many fall due on each day; whatever is already overdue counts as today. Reviewing on the day it falls due is what keeps the gaps growing.', 'pal-prog-forecast-card');
    }
    function stationsCard(p, ms) {
      var sort = sortId(app.pref('progressSort', 'route')), rowsHost = h('div', { id: 'pal-prog-rows', role: 'group', 'aria-label': 'Stations' });
      var sel = h('select', { class: 'sne-input', id: 'pal-prog-sort', 'aria-label': 'Sort the stations' }, SORTS.map(function (s) { return h('option', { value: s.id, text: s.label, title: s.title, selected: s.id === sort }); }));
      sel.value = sort;
      function open(id) { app.go('walk', { from: id }); }
      function paintRows(key) {
        var q = app.palace(), now = app.now();
        clear(rowsHost);
        if (!q) { return; }
        stationRows(q, now, key).forEach(function (r) {
          var when = r.state === 'new' ? 'not reviewed yet' : (r.state === 'due' ? 'due ' + D.rel(r.due, now) : 'next review ' + D.rel(r.due, now));
          var title = 'Station ' + r.index + ': ' + r.name + ' (' + r.zone + '), ' + STATE_TEXT[r.state].toLowerCase() + ', ' + when + ', ' + r.mastery + '% learned' + (r.lapses ? ', missed ' + D.plural(r.lapses, 'time') : '') + '. Click to walk from here.';
          var el = h('div', { class: 'pal-mrow pal-mrow-st', role: 'button', tabindex: '0', 'data-station': r.id, 'data-state': r.state, 'aria-label': title, title: title }, [
            h('span', { class: 'pal-num', text: String(r.index) }),
            h('span', { class: 'pal-nm', text: r.name }),
            h('span', { class: 'pal-chip', 'data-kind': STATE_KIND[r.state], text: STATE_TEXT[r.state] }),
            meter(r.mastery, r.name + ' ' + r.mastery + '% learned'),
            h('span', { class: 'pal-num', text: r.mastery + '%' })]);
          el.addEventListener('click', function () { open(r.id); });
          el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { if (e.preventDefault) { e.preventDefault(); } open(r.id); } });
          rowsHost.appendChild(el);
        });
      }
      sel.addEventListener('change', function () { var v = sortId(sel.value); app.setPref({ progressSort: v }); paintRows(v); });
      paintRows(sort);
      var kids = [];
      var rooms = zoneRows(p, ms);
      if (rooms.length > 1) {
        kids.push(h('div', { class: 'pal-lab', text: 'By room' }));
        kids.push(h('div', { id: 'pal-prog-rooms' }, rooms.map(function (z) {
          var extra = z.due ? ', ' + z.due + ' due' : '';
          return h('div', { class: 'pal-lrow', 'data-zone': z.id }, [h('span', { class: 'pal-nm', title: z.name, text: z.name }), meter(z.mastery, z.name + ' ' + z.mastery + '% learned'), h('span', { class: 'pal-num', text: z.mastery + '% · ' + D.plural(z.stations, 'station') + extra })]);
        })));
      }
      kids.push(h('div', { class: 'pal-row', style: { justifyContent: 'space-between', margin: 'var(--sne-space-3) 0 var(--sne-space-1)' } }, [h('span', { class: 'pal-lab', text: 'Every station' }), h('label', { class: 'pal-row' }, [h('span', { class: 'pal-small pal-muted', text: 'Sort' }), sel])]));
      kids.push(rowsHost);
      var empty = P.stats(p).stations - withItems(p).length;
      if (empty > 0) { kids.push(h('p', { class: 'pal-muted pal-small', text: D.plural(empty, 'station') + (empty === 1 ? ' has' : ' have') + ' no items yet and so ' + (empty === 1 ? 'is' : 'are') + ' not scheduled.' })); }
      return card('Stations', kids, 'Mastery is how firmly a station is learned: it climbs with every rung of the review ladder and sinks while the station is overdue. Click a station to walk the route from there.', 'pal-prog-stations');
    }
    function calendarCard(p) {
      var weeks = oneOf(HEAT_WEEKS, app.pref('progressWeeks', 26), 26), body = h('div', { id: 'pal-prog-heat-body' });
      var seg = segmented(HEAT_WEEKS.map(function (w) { return { id: w, label: w + ' weeks', title: 'Show the last ' + w + ' weeks' }; }), weeks, function (w) { app.setPref({ progressWeeks: w }); paint(w); }, 'Weeks to show', 'pal-prog-weeks-');
      function paint(w) {
        var q = app.palace();
        clear(body);
        if (!q) { return; }
        var ms = app.now(), hc = heatCells(q.stats, ms, w), st = answerTotals(q.stats), sk = L.streak(q.stats, ms);
        var summary = hc.total ? D.plural(hc.total, 'answer') + ' on ' + D.plural(hc.active, 'day') + ' in the last ' + hc.weeks + ' weeks.' : 'No practice in the last ' + hc.weeks + ' weeks.';
        var grid = h('div', { class: 'pal-heat', id: 'pal-prog-heat', role: 'img', 'aria-label': summary + ' Each square is a day, darker means more answers.' }, hc.cells.map(function (c) {
          return c.future ? h('i', { 'data-l': '0', 'data-future': 'true', 'aria-hidden': 'true', style: { visibility: 'hidden' } }) : h('i', { 'data-l': String(c.level), 'data-day': c.day, title: c.title });
        }));
        var dow = h('div', { class: 'pal-heat-dow', 'aria-hidden': 'true' }, ['Mon', '', 'Wed', '', 'Fri', '', ''].map(function (t) { return h('span', { text: t }); }));
        body.appendChild(h('div', { class: 'pal-heat-wrap' }, [dow, grid]));
        body.appendChild(h('div', { class: 'pal-heat-legend', 'aria-hidden': 'true' }, [h('span', { text: 'Less' }), h('i', { 'data-l': '0' }), h('i', { 'data-l': '1' }), h('i', { 'data-l': '2' }), h('i', { 'data-l': '3' }), h('i', { 'data-l': '4' }), h('span', { text: 'More' })]));
        body.appendChild(h('p', { class: 'pal-muted pal-small', id: 'pal-prog-heat-text', text: summary + (st.first ? ' Practising since ' + st.first + '.' : '') + ' Streak ' + sk.current + ', best ' + sk.best + '. Walks are not counted here, only answers.' }));
        setTimeout(function () { if (!W.dead) { try { grid.scrollLeft = grid.scrollWidth; } catch (e) { /* not scrollable here */ } } }, 0);
      }
      paint(weeks);
      return card('Practice calendar', [h('div', { class: 'pal-row', style: { justifyContent: 'flex-end', marginBottom: 'var(--sne-space-2)' } }, [seg.el]), body],
        'Short, regular practice beats a long session now and then. A few answers a day keep the streak and the schedule on track.', 'pal-prog-heat-card');
    }
    function ladderCard(p, ms) {
      var lad = ladder(p, ms), kids = [];
      function rung(label, n, due, share, level, extra) {
        return h('div', { class: 'pal-lrow', 'data-rung': extra }, [h('span', { class: 'pal-nm', text: label }), meter(share, label + ': ' + n + ' stations', level), h('span', { class: 'pal-num', text: n + (due ? ' (' + due + ' due)' : '') })]);
      }
      var top = Math.max(lad.fresh, lad.max);
      kids.push(rung('Not started', lad.fresh, 0, pct(lad.fresh, top), 'weak', 'new'));
      lad.rungs.forEach(function (r) { kids.push(rung('Every ' + r.label, r.n, r.due, pct(r.n, top), K.levelOf(r.stage / (lad.rungs.length - 1) * 100), String(r.stage))); });
      return card('The review ladder', [h('div', { id: 'pal-prog-ladder' }, kids)],
        'A right answer moves a station one rung up (a very easy one, two); a miss sends it back to the first rung. Each rung waits longer than the one before, so the stations you know best are asked least often. A station on the 60-day rung or higher is in long-term memory.', 'pal-prog-ladder-card');
    }
    function answersCard(p) {
      var g = gradeTotals(p), drills = drillStats(p), kids = [];
      if (!g.n) {
        kids.push(h('p', { class: 'pal-muted', id: 'pal-prog-noanswers', text: 'No answers yet. Each station remembers its last 30 answers; they show up here after your first review.' }));
        return card('How you answer', kids, null, 'pal-prog-answers');
      }
      kids.push(h('div', { class: 'pal-row', id: 'pal-prog-grades' }, [
        h('span', { class: 'pal-chip', 'data-kind': 'bad', text: 'Again ' + g.again }), h('span', { class: 'pal-chip', 'data-kind': 'warn', text: 'Hard ' + g.hard }),
        h('span', { class: 'pal-chip', 'data-kind': 'good', text: 'Good ' + g.good }), h('span', { class: 'pal-chip', 'data-kind': 'good', text: 'Easy ' + g.easy }),
        h('span', { class: 'pal-muted pal-small', text: pct(g.good + g.easy, g.n) + '% good or easy' })]));
      kids.push(h('div', { class: 'pal-lab', style: { margin: 'var(--sne-space-3) 0 var(--sne-space-1)' }, text: 'By drill' }));
      kids.push(h('div', { id: 'pal-prog-drills' }, drills.map(function (d) {
        return h('div', { class: 'pal-lrow', 'data-drill': d.id }, [h('span', { class: 'pal-nm', title: d.label, text: d.label }), meter(d.pct, d.label + ': ' + d.pct + '% right'),
          h('span', { class: 'pal-num', text: d.pct + '% of ' + d.n + (d.medianMs ? ' · ' + durText(d.medianMs) : '') })]);
      })));
      kids.push(h('p', { class: 'pal-muted pal-small', text: 'Counted from each station\u2019s last 30 answers. Backwards, shuffled and blank-page drills are harder than a forwards walk, so a lower score there is normal and still the best test of a route.' }));
      return card('How you answer', kids, null, 'pal-prog-answers');
    }
    function lifeCard(p, ms, retired) {
      var ra = K.retireAdvice(p, ms), stc = P.stats(p), btns = [];
      var text = retired ? 'This palace is retired. It stays in your library and can still be opened, walked and exported. Bring it back to review it again where it stopped.'
        : (ra.suggest ? ra.text : 'When you know the material for good, retire the palace so it stops asking for reviews, or reuse its route for something new. Neither throws anything away.');
      if (retired) { btns.push(D.btn('↩ Bring it back', { variant: 'primary', size: 'sm', id: 'pal-prog-unretire-2', onClick: bringBack })); }
      else { btns.push(D.btn('💤 Retire this palace', { variant: ra.suggest ? 'primary' : undefined, size: 'sm', id: 'pal-prog-retire', onClick: function () { var q = app.palace(); if (q) { setRetired(app, q, true); } } })); }
      if (stc.stations) { btns.push(D.btn('♻ Reuse the route…', { size: 'sm', id: 'pal-prog-reuse', title: 'Keep the places, clear the items, start fresh with new material', onClick: function () { var q = app.palace(); if (q) { reuseRoute(app, q); } } })); }
      return card('When you know it', [h('p', { class: 'pal-small', text: text }), h('div', { class: 'pal-row' }, btns)], null, 'pal-prog-life');
    }

    function draw() {
      var p = app.palace();
      clear(wrap);
      if (!p) { return; }
      var ms = app.now(), retired = p.status === 'retired', sum = summarize(p, ms), c = sum.counts;
      wrap.appendChild(header(p, sum, c.total > 0));
      if (retired) { wrap.appendChild(retiredNote()); }
      if (!c.total) { wrap.appendChild(emptyState()); return; }
      wrap.appendChild(tiles(sum, retired));
      var steps = K && K.nextSteps ? K.nextSteps(p, ms) : [];
      if (steps.length) { wrap.appendChild(stepsCard(p, steps)); }
      wrap.appendChild(statsCard(p, sum));
      wrap.appendChild(attentionCard(p, ms));
      wrap.appendChild(forecastCard(p));
      wrap.appendChild(stationsCard(p, ms));
      wrap.appendChild(calendarCard(p));
      wrap.appendChild(ladderCard(p, ms));
      wrap.appendChild(answersCard(p));
      wrap.appendChild(lifeCard(p, ms, retired));
    }

    offChange = app.onChange(function (ev) { if (!W.dead && ev && ev.kind === 'palace') { draw(); } });
    draw();
    return {
      destroy: function () { W.dead = true; if (offChange) { offChange(); offChange = null; } },
      redraw: draw
    };
  }

  var api = {
    render: render, SORTS: SORTS, FORECAST_DAYS: FORECAST_DAYS, HEAT_WEEKS: HEAT_WEEKS,
    intervalLabel: intervalLabel, dayInfo: dayInfo, answerTotals: answerTotals, medianMs: medianMs, gradeTotals: gradeTotals, drillStats: drillStats, ladder: ladder, nextDue: nextDue,
    forecastBars: forecastBars, forecastText: forecastText, heatLevel: heatLevel, heatCells: heatCells, zoneRows: zoneRows, stationRows: stationRows, weakStations: weakStations,
    summarize: summarize, toText: toText, runStep: runStep
  };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceProgress = api;
}(typeof self !== 'undefined' ? self : this));
