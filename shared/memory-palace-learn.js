/**
 * 🏛 Memory palace — learning engine (pure: no DOM, no network). Classic script (self.SNEPalaceLearn), also module.exports.
 * Everything that decides WHEN and WHAT to practise lives here: the spaced-review scheduler (one schedule per station),
 * the drills (forwards, backwards, shuffled, "which station holds …?", "what is at station 7?", neighbours, meaning, free recall),
 * forgiving answer matching, the guided walk script, progress numbers (mastery, forecast, streak) and the number helpers
 * (Major system, capacity planner).
 *
 * Time is always passed in (ms since the epoch) so every function is testable. Day keys are the user's LOCAL calendar days.
 * Palaces are the objects of memory-palace-core.js (SNEPalace); every function that changes one returns a new palace.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceLearn = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY_MS = 86400000;
  /** Review ladder in days (stage 0 = about ten minutes). Good answers climb one rung, easy ones two, a miss falls back to the start. */
  var STAGES = [0.007, 1, 3, 7, 14, 30, 60, 120, 240];

  function core() {
    var g = typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (g && g.SNEPalace) { return g.SNEPalace; }
    if (typeof require === 'function') { try { return require('./memory-palace-core.js'); } catch (e) { return null; } }
    return null;
  }
  function P() { var c = core(); if (!c) { throw new Error('memory-palace-core.js is not loaded'); } return c; }

  // ── random (seedable for tests) ─────────────────────────────────────────────────────────────────
  function makeRng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(list, rng) {
    var a = list.slice(), r = typeof rng === 'function' ? rng : Math.random;
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(r() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  // ── calendar days (local) ───────────────────────────────────────────────────────────────────────
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function addDays(key, n) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function dueMs(srs) { var t = srs && srs.due ? Date.parse(srs.due) : NaN; return isFinite(t) ? t : 0; }

  // ── spaced review (one schedule per station) ────────────────────────────────────────────────────
  /** The schedule after one answer. grade: again | hard | good | easy. A good answer before the station is due is practice only:
   *  it is logged but does not move the schedule, so cramming cannot fake a long interval. */
  function gradeStation(srs, grade, ms, opts) {
    opts = opts || {};
    var s = P().normSrs(srs);
    var g = P().GRADES.indexOf(grade) >= 0 ? grade : 'good';
    var at = new Date(ms).toISOString();
    var due = dueMs(s);
    var logEntry = { at: at, grade: g, ms: Math.max(0, Math.min(3600000, Math.round(opts.ms || 0))), drill: /^[a-z-]{1,20}$/.test(opts.drill || '') ? opts.drill : '' };
    var early = due && ms < due - 60000 && g !== 'again' && s.reps > 0;
    s.reps += 1;
    s.last = at;
    s.log = s.log.concat([logEntry]).slice(-P().LIMITS.log);
    if (early) { return s; }
    var fresh = s.reps === 1 && !due;
    if (g === 'again') { s.stage = 0; s.ease = Math.max(0.7, s.ease - 0.2); s.lapses += 1; }
    else if (g === 'hard') { s.stage = fresh ? 1 : Math.max(1, s.stage); s.ease = Math.max(0.7, s.ease - 0.05); }
    else if (g === 'good') { s.stage = Math.min(STAGES.length - 1, s.stage + 1); }
    else { s.stage = Math.min(STAGES.length - 1, s.stage + 2); s.ease = Math.min(2, s.ease + 0.1); }
    s.ease = Math.round(s.ease * 100) / 100;
    s.interval = Math.round(STAGES[s.stage] * s.ease * 1000) / 1000;
    s.due = new Date(ms + s.interval * DAY_MS).toISOString();
    return s;
  }
  /** new | learning | due | young | mature (due wins: an overdue station is "due" whatever its age). */
  function state(srs, ms) {
    if (!srs || (!srs.reps && !srs.due)) { return 'new'; }
    var due = dueMs(srs);
    if (due && due <= ms) { return 'due'; }
    if (srs.interval < 1) { return 'learning'; }
    return srs.interval < 21 ? 'young' : 'mature';
  }
  /** Return the palace with one station's schedule moved by an answer. Progress is not an edit: updatedAt stays as it was. */
  function reviewStation(p, stationId, grade, ms, opts) {
    var hit = P().find(p, stationId);
    if (!hit || hit.type !== 'station') { return p; }
    var next = Object.assign({}, hit.station, { srs: gradeStation(hit.station.srs, grade, ms, opts) });
    var sts = hit.zone.stations.slice();
    sts[hit.stationIndex] = next;
    var zones = p.zones.slice();
    zones[hit.zoneIndex] = Object.assign({}, hit.zone, { stations: sts });
    return Object.assign({}, p, { zones: zones });
  }
  function withItems(p) { return P().route(p).filter(function (r) { return r.station.items.length; }); }
  /** What to review now: due stations (most overdue first), then new ones in route order (newPerSession of them). */
  function queue(p, ms, opts) {
    opts = opts || {};
    var limitNew = opts.newPerSession == null ? 5 : opts.newPerSession;
    var due = [], fresh = [];
    withItems(p).forEach(function (r) {
      var st = state(r.station.srs, ms);
      var row = { station: r.station, zone: r.zone, index: r.index, state: st, overdueDays: 0 };
      if (st === 'due') { row.overdueDays = Math.max(0, Math.round((ms - dueMs(r.station.srs)) / DAY_MS * 100) / 100); due.push(row); }
      else if (st === 'new') { fresh.push(row); }
    });
    due.sort(function (a, b) { return b.overdueDays - a.overdueDays || a.index - b.index; });
    return due.concat(fresh.slice(0, Math.max(0, limitNew)));
  }
  function counts(p, ms) {
    var c = { total: 0, new: 0, due: 0, learning: 0, young: 0, mature: 0, next24h: 0 };
    withItems(p).forEach(function (r) {
      c.total++;
      var st = state(r.station.srs, ms);
      c[st]++;
      var d = dueMs(r.station.srs);
      if (st !== 'due' && st !== 'new' && d && d <= ms + DAY_MS) { c.next24h++; }
    });
    return c;
  }
  /** How many stations fall due on each of the next days (day 0 holds everything already overdue). */
  function forecast(p, ms, days) {
    var n = Math.max(1, Math.min(90, days || 14));
    var start = dayKey(ms), out = [];
    for (var i = 0; i < n; i++) { out.push({ day: addDays(start, i), n: 0 }); }
    withItems(p).forEach(function (r) {
      var d = dueMs(r.station.srs);
      if (!d) { return; }
      var key = d <= ms ? start : dayKey(d);
      for (var i = 0; i < out.length; i++) { if (out[i].day === key) { out[i].n++; break; } }
    });
    return out;
  }
  var STAGE_MASTERY = [0.05, 0.25, 0.4, 0.55, 0.7, 0.82, 0.9, 0.96, 1];
  /** 0–100 per station and for the palace: how firmly the station is learned, lowered while it is overdue. */
  function mastery(p, ms) {
    var per = {}, sum = 0, n = 0;
    withItems(p).forEach(function (r) {
      var s = r.station.srs, m = 0;
      if (s.reps > 0) {
        m = STAGE_MASTERY[Math.max(0, Math.min(STAGE_MASTERY.length - 1, s.stage))];
        var d = dueMs(s);
        if (d && d < ms && s.interval > 0) { m *= Math.max(0.3, 1 - 0.5 * Math.min(1, (ms - d) / (s.interval * DAY_MS))); }
      }
      per[r.station.id] = Math.round(m * 100);
      sum += m; n++;
    });
    return { palace: n ? Math.round(sum / n * 100) : 0, stations: per };
  }
  /** Consecutive days with practice. The streak is still alive if today has nothing yet but yesterday had. */
  function streak(statsObj, ms) {
    var days = statsObj && statsObj.days ? statsObj.days : {};
    var keys = Object.keys(days).filter(function (k) { return days[k] && days[k].n > 0; }).sort();
    var best = 0, run = 0, prev = '';
    keys.forEach(function (k) { run = prev && addDays(prev, 1) === k ? run + 1 : 1; best = Math.max(best, run); prev = k; });
    var today = dayKey(ms), cur = 0, k = days[today] && days[today].n > 0 ? today : addDays(today, -1);
    while (days[k] && days[k].n > 0) { cur++; k = addDays(k, -1); }
    return { current: cur, best: best };
  }
  /** Count a practice session in the palace's stats (reviewed = answers given, correct = the good ones). */
  function recordSession(p, ms, info) {
    info = info || {};
    var st = JSON.parse(JSON.stringify(p.stats || P().normStats(null)));
    var key = dayKey(ms);
    var reviewed = Math.max(0, info.reviewed | 0), correct = Math.max(0, info.correct | 0);
    if (reviewed || correct) {
      var d = st.days[key] || { n: 0, ok: 0 };
      d.n += reviewed;
      d.ok += correct;
      st.days[key] = d;
    }
    if (info.walk) { st.walks += 1; st.lastWalk = new Date(ms).toISOString(); }
    if (info.reviewed || info.walk) { st.sessions += 1; st.lastSession = new Date(ms).toISOString(); }
    return Object.assign({}, p, { stats: P().normStats(st) });
  }
  /** Retention over the last answers of every station (share of good / easy), as a 0–100 number or null when there is no data. */
  function retention(p, lastN) {
    var good = 0, total = 0, n = Math.max(1, lastN || 200), all = [];
    P().route(p).forEach(function (r) { r.station.srs.log.forEach(function (e) { all.push(e); }); });
    all.sort(function (a, b) { return a.at < b.at ? -1 : 1; });
    all.slice(-n).forEach(function (e) { total++; if (e.grade === 'good' || e.grade === 'easy') { good++; } });
    return total ? Math.round(good / total * 100) : null;
  }

  // ── forgiving answer matching ───────────────────────────────────────────────────────────────────
  function normalizeAnswer(s) {
    var t = String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    t = t.replace(/&/g, ' and ').replace(/[.,;:!?'"`´’‘“”()[\]{}<>\/\\|_*~^=+\-–—]/g, ' ').replace(/\s+/g, ' ').trim();
    return t;
  }
  function stripArticle(t) { return t.replace(/^(?:the|a|an)\s+/, ''); }
  function digitsOf(s) { return String(s).replace(/[^0-9]/g, ''); }
  function lev(a, b, max) {
    if (a === b) { return 0; }
    if (Math.abs(a.length - b.length) > max) { return max + 1; }
    var prev = [], cur = [], i, j;
    for (j = 0; j <= b.length; j++) { prev[j] = j; }
    for (i = 1; i <= a.length; i++) {
      cur[0] = i;
      var rowMin = cur[0];
      for (j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
        if (cur[j] < rowMin) { rowMin = cur[j]; }
      }
      if (rowMin > max) { return max + 1; }
      var t = prev; prev = cur; cur = t;
    }
    return prev[b.length];
  }
  /** Same answer, allowing for case, accents, punctuation, a leading article and small typos (one for 4+ letters, two for 9+). */
  function similar(a, b) {
    var x = stripArticle(normalizeAnswer(a)), y = stripArticle(normalizeAnswer(b));
    if (!x || !y) { return false; }
    if (x === y) { return true; }
    if (/^\d[\d\s]*$/.test(x) && /^\d[\d\s]*$/.test(y)) { return digitsOf(x) === digitsOf(y); }
    var len = Math.max(x.length, y.length);
    var max = len >= 9 ? 2 : (len >= 4 ? 1 : 0);
    return max > 0 && lev(x, y, max) <= max;
  }
  function splitParts(s) {
    return String(s == null ? '' : s).split(/\r?\n|;|\s+(?:and|&)\s+/i).reduce(function (acc, line) {
      return acc.concat(line.split(','));
    }, []).map(function (x) { return x.replace(/^\s*(?:\d{1,3}[.)]|[-*•])\s*/, '').trim(); }).filter(Boolean);
  }
  /** Compare a typed answer with what was expected. opts.all (default true): every expected answer must appear.
   *  → {ok, score 0–1, hits [expected], missing [expected], extra [typed], parts} */
  function matchAnswer(typed, expected, opts) {
    opts = opts || {};
    var exp = (expected || []).filter(function (e) { return String(e).trim() !== ''; });
    var out = { ok: false, score: 0, hits: [], missing: [], extra: [], parts: [] };
    if (!exp.length) { return out; }
    var whole = String(typed == null ? '' : typed);
    var parts = splitParts(whole);
    out.parts = parts;
    var used = {};
    exp.forEach(function (e) {
      var hit = false, i;
      // the whole typed text may be one answer that itself contains commas ("salt, pepper")
      if (similar(whole, e)) { hit = true; for (i = 0; i < parts.length; i++) { used[i] = true; } }
      for (i = 0; i < parts.length && !hit; i++) { if (!used[i] && similar(parts[i], e)) { used[i] = true; hit = true; } }
      if (!hit) {
        // a longer expected phrase may sit inside a sentence the person typed
        var ne = stripArticle(normalizeAnswer(e)), nw = ' ' + normalizeAnswer(whole) + ' ';
        if (ne.split(' ').length >= 2 && nw.indexOf(' ' + ne + ' ') >= 0) {
          hit = true;
          parts.forEach(function (part, k) { if ((' ' + ne + ' ').indexOf(' ' + normalizeAnswer(part) + ' ') >= 0) { used[k] = true; } });
        }
      }
      (hit ? out.hits : out.missing).push(e);
    });
    parts.forEach(function (p0, i) { if (!used[i] && !out.hits.some(function (h) { return similar(p0, h); })) { out.extra.push(p0); } });
    out.score = Math.round(out.hits.length / exp.length * 1000) / 1000;
    out.ok = opts.all === false ? out.hits.length > 0 : out.hits.length === exp.length;
    return out;
  }
  /** The schedule grade a typed answer earns (the person can always change it): all right = good, half right = hard, else again. */
  function gradeFromMatch(m) { return m.ok ? 'good' : (m.score >= 0.5 ? 'hard' : 'again'); }

  // ── drills ──────────────────────────────────────────────────────────────────────────────────────
  var MODES = [
    { id: 'forward', icon: '➡️', label: 'Walk it forwards', blurb: 'Station by station in order: say what you placed before you look.' },
    { id: 'backward', icon: '⬅️', label: 'Walk it backwards', blurb: 'From the last station to the first. The best proof that the route is really yours.' },
    { id: 'random', icon: '🔀', label: 'Shuffled stations', blurb: 'Stations in random order, so you cannot lean on the sequence.' },
    { id: 'item-to-place', icon: '🔎', label: 'Which station holds …?', blurb: 'You get an item; name its station or its number.' },
    { id: 'number', icon: '🔢', label: 'What is at station N?', blurb: 'Jump straight to a number, like item 17 of a list.' },
    { id: 'neighbour', icon: '↔️', label: 'What comes next or before?', blurb: 'Given one item, name its neighbour on the route.' },
    { id: 'meaning', icon: '💡', label: 'Meaning or answer', blurb: 'You get the item; say its meaning, fact or answer, then check yourself.' },
    { id: 'picture', icon: '🖼', label: 'Picture first', blurb: 'You get the picture of an item, or the photo of a station, with no words. Say what it stands for.' },
    { id: 'map', icon: '🗺', label: 'From the floor plan', blurb: 'One spot lights up on a blank floor plan. Say what you placed there.' },
    { id: 'route-click', icon: '👆', label: 'Click the route', blurb: 'A floor plan with every name hidden. Click the stations in walking order. Practice only: it changes no schedule.' },
    { id: 'mixed', icon: '🎲', label: 'Mixed', blurb: 'All of the above, shuffled. The hardest and the most like real use.' },
    { id: 'free', icon: '📝', label: 'Blank page', blurb: 'Write the whole list from memory in order, then see what was missing.' }
  ];
  function textOf(st) { return st.items.map(function (i) { return i.text.trim(); }).filter(Boolean); }
  /** Route entries that have at least one item with words (the ones a drill can ask about), inside an optional from–to window. */
  function askable(p, opts) {
    opts = opts || {};
    var ids = opts.stationIds && opts.stationIds.length ? opts.stationIds : null;
    return P().route(p).filter(function (r) {
      if (!textOf(r.station).length) { return false; }
      if (opts.from && r.index < opts.from) { return false; }
      if (opts.to && r.index > opts.to) { return false; }
      return !ids || ids.indexOf(r.station.id) >= 0;
    });
  }
  function reveal(r) {
    return { number: r.index, station: r.station.name, zone: r.zone.name, description: r.station.description, leadIn: r.station.leadIn,
      photo: r.station.photo ? r.station.photo.data : '', items: r.station.items.map(itemOut) };
  }
  /** An item as the page needs it in a question or a walk step; the picture (art) is only there when the item has one. */
  function itemOut(i) {
    var o = { id: i.id, kind: i.kind, text: i.text, detail: i.detail, image: i.image };
    if (i.art) { o.art = i.art; }
    return o;
  }
  function hintOf(r, opts) { return opts && opts.hints === false ? '' : r.zone.name + (r.station.description ? ' — ' + r.station.description : ''); }
  function qPlace(r, opts, type) {
    var q = { type: type || 'place-to-item', stationId: r.station.id, number: r.index, expected: textOf(r.station), check: 'all', reveal: reveal(r), hint: hintOf(r, opts) };
    q.prompt = type === 'number-to-item' ? 'What is at station ' + r.index + '?' : 'Station ' + r.index + ': ' + r.station.name + '. What did you place here?';
    return q;
  }
  /** The questions of one drill. mode: see MODES. opts: count, from, to, stationIds, hints, rng, direction ('after' | 'before' | undefined = both). */
  function buildDrill(p, mode, opts) {
    opts = opts || {};
    var rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    var rows = askable(p, opts), out = [];
    var all = askable(p, { hints: opts.hints });
    var limit = function (list, def) { var n = opts.count > 0 ? opts.count : (def || list.length); return list.slice(0, n); };
    function pushItems(list) {
      list.forEach(function (x) { out.push(x); });
    }
    function neighbour(r, dir) {
      var at = -1;
      all.forEach(function (x, i) { if (x.station.id === r.station.id) { at = i; } });
      var other = all[at + (dir === 'before' ? -1 : 1)];
      if (!other) { return null; }
      return { type: 'neighbour', stationId: other.station.id, number: other.index, direction: dir, expected: textOf(other.station), check: 'all', reveal: reveal(other),
        prompt: 'What comes ' + (dir === 'before' ? 'BEFORE' : 'AFTER') + ' “' + textOf(r.station).join(', ') + '” (station ' + r.index + ')?', hint: '' };
    }
    function itemToPlace(r, it) {
      return { type: 'item-to-place', stationId: r.station.id, itemId: it.id, number: r.index, expected: [r.station.name, String(r.index)], check: 'any', reveal: reveal(r), hint: '',
        prompt: 'Where did you put “' + it.text.trim() + '”? Name the station or its number.' };
    }
    function meaning(r, it) {
      return { type: 'meaning', stationId: r.station.id, itemId: it.id, number: r.index, expected: [it.detail.trim()], check: 'self', reveal: reveal(r), hint: '',
        prompt: '“' + it.text.trim() + '” — what is the meaning, fact or answer?' };
    }
    var m = mode;
    if (m === 'forward') { pushItems(limit(rows).map(function (r) { return qPlace(r, opts); })); }
    else if (m === 'backward') { pushItems(limit(rows.slice().reverse()).map(function (r) { return qPlace(r, opts); })); }
    else if (m === 'random') { pushItems(limit(shuffle(rows, rng), 20).map(function (r) { return qPlace(r, opts); })); }
    else if (m === 'number') { pushItems(limit(shuffle(rows, rng), 15).map(function (r) { return qPlace(r, opts, 'number-to-item'); })); }
    else if (m === 'item-to-place') {
      var pairs = [];
      rows.forEach(function (r) { r.station.items.forEach(function (it) { if (it.text.trim()) { pairs.push({ r: r, it: it }); } }); });
      pushItems(limit(shuffle(pairs, rng), 20).map(function (x) { return itemToPlace(x.r, x.it); }));
    } else if (m === 'neighbour') {
      var qs = [];
      shuffle(rows, rng).forEach(function (r) {
        var dir = opts.direction || (rng() < 0.5 ? 'after' : 'before');
        var q = neighbour(r, dir) || neighbour(r, dir === 'after' ? 'before' : 'after');
        if (q) { qs.push(q); }
      });
      pushItems(limit(qs, 15));
    } else if (m === 'meaning') {
      var ms = [];
      rows.forEach(function (r) { r.station.items.forEach(function (it) { if (it.text.trim() && it.detail.trim()) { ms.push(meaning(r, it)); } }); });
      pushItems(limit(shuffle(ms, rng), 15));
    } else if (m === 'picture') {
      var pics = [];
      rows.forEach(function (r) {
        r.station.items.forEach(function (it) {
          if (it.art && it.text.trim()) {
            pics.push({ type: 'picture-to-item', stationId: r.station.id, itemId: it.id, number: r.index, art: it.art, expected: [it.text.trim()], check: 'all', reveal: reveal(r), hint: '',
              prompt: 'What does this picture stand for?' });
          }
        });
        if (r.station.photo && r.station.photo.data) {
          pics.push({ type: 'photo-to-items', stationId: r.station.id, number: r.index, photo: r.station.photo.data, expected: textOf(r.station), check: 'all', reveal: reveal(r), hint: '',
            prompt: 'This is one of your stations. What did you place here?' });
        }
      });
      pushItems(limit(shuffle(pics, rng), 15));
    } else if (m === 'map') {
      pushItems(limit(shuffle(rows, rng), 15).map(function (r) {
        return { type: 'map-to-item', stationId: r.station.id, number: r.index, here: r.station.id, expected: textOf(r.station), check: 'all', reveal: reveal(r), hint: '',
          prompt: 'The lit spot on the floor plan is a station. What did you place there?' };
      }));
    } else if (m === 'route-click') {
      var line = P().route(p).filter(function (r) { return (!opts.from || r.index >= opts.from) && (!opts.to || r.index <= opts.to); });
      line = (opts.stationIds && opts.stationIds.length ? line.filter(function (r) { return opts.stationIds.indexOf(r.station.id) >= 0; }) : line);
      line = opts.count > 0 ? line.slice(0, opts.count) : line;
      if (line.length >= 2) {
        out.push({ type: 'route-click', stationId: '', number: 0, expected: [], check: 'route', reveal: null, hint: '', prompt: 'Click the stations in walking order, starting with station ' + line[0].index + '.',
          order: line.map(function (r) { return { id: r.station.id, number: r.index, name: r.station.name, zone: r.zone.name }; }) });
      }
    } else if (m === 'mixed') {
      var pool = [];
      rows.forEach(function (r) {
        pool.push(qPlace(r, opts), qPlace(r, opts, 'number-to-item'));
        r.station.items.forEach(function (it) { if (it.text.trim()) { pool.push(itemToPlace(r, it)); if (it.detail.trim()) { pool.push(meaning(r, it)); } } });
        var nb = neighbour(r, rng() < 0.5 ? 'after' : 'before');
        if (nb) { pool.push(nb); }
      });
      pushItems(limit(shuffle(pool, rng), 12));
    } else if (m === 'free') {
      out.push({ type: 'free', stationId: '', number: 0, expected: [], check: 'free', reveal: null, hint: '', prompt: 'Write every item in route order, from memory. One per line.' });
    }
    return out.map(function (q, i) { q.id = 'q' + (i + 1); return q; });
  }

  /** The things a person typed in a free recall, in order: a line that is exactly one expected item stays whole ("Salt and pepper"),
   *  any other line is split at commas, semicolons and "and". */
  function recallUnits(typed, expectedTexts) {
    var units = [];
    String(typed == null ? '' : typed).split(/\r?\n/).forEach(function (line) {
      var clean = line.replace(/^\s*(?:\d{1,3}[.)]|[-*•])\s*/, '').trim();
      if (!clean) { return; }
      if (expectedTexts.some(function (t) { return similar(clean, t); })) { units.push(clean); }
      else { splitParts(clean).forEach(function (x) { units.push(x); }); }
    });
    return units;
  }
  /** Free recall: compare a typed list with the palace in route order. → {total, found, missing, extra, inOrder, score, orderScore, perStation} */
  function compareRecall(p, typed, opts) {
    opts = opts || {};
    var expectedItems = [];
    P().route(p).forEach(function (r) {
      if (opts.from && r.index < opts.from) { return; }
      if (opts.to && r.index > opts.to) { return; }
      r.station.items.forEach(function (it) { if (it.text.trim()) { expectedItems.push({ index: r.index, station: r.station, item: it }); } });
    });
    var list = recallUnits(typed, expectedItems.map(function (e) { return e.item.text; }));
    var used = {}, matchedAt = [], found = 0, missing = [], perStation = {};
    expectedItems.forEach(function (e) {
      var hit = -1;
      for (var i = 0; i < list.length && hit < 0; i++) { if (!used[i] && similar(list[i], e.item.text)) { hit = i; } }
      var st = perStation[e.station.id] || (perStation[e.station.id] = { found: 0, total: 0 });
      st.total++;
      if (hit >= 0) { used[hit] = true; found++; st.found++; matchedAt.push(hit); }
      else { missing.push({ index: e.index, station: e.station.name, text: e.item.text }); }
    });
    var extra = list.filter(function (x, i) { return !used[i]; });
    // longest increasing subsequence of the typed positions = how much came out in the right order
    var tails = [];
    matchedAt.forEach(function (v) {
      var lo = 0, hi = tails.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (tails[mid] < v) { lo = mid + 1; } else { hi = mid; } }
      tails[lo] = v;
    });
    var total = expectedItems.length;
    return { total: total, found: found, missing: missing, extra: extra, inOrder: tails.length, score: total ? Math.round(found / total * 1000) / 1000 : 0,
      orderScore: found ? Math.round(tails.length / found * 1000) / 1000 : 0, perStation: perStation };
  }
  /** The schedule grade of every station after a free recall: all items = good, some = hard, none = again. */
  function gradesFromRecall(result) {
    var out = {};
    Object.keys(result.perStation).forEach(function (id) {
      var s = result.perStation[id];
      out[id] = s.found === s.total ? 'good' : (s.found > 0 ? 'hard' : 'again');
    });
    return out;
  }

  // ── the guided walk ─────────────────────────────────────────────────────────────────────────────
  var WALK_MODES = [
    { id: 'study', icon: '👀', label: 'Study walk', blurb: 'See each station, its items and your images. Slow down and add senses to every image.' },
    { id: 'recall', icon: '🧠', label: 'Recall walk', blurb: 'The station first, your memory second: say what is here, then reveal it.' },
    { id: 'blind', icon: '🙈', label: 'Eyes-closed walk', blurb: 'Only the numbers and names are read out. Everything else happens in your head.' }
  ];
  var WALK_TIPS = [
    'Slow down. Spend a few seconds just seeing the place before the image arrives.',
    'Add one more sense: what does the image smell, sound or feel like?',
    'Make the image bigger, louder or sillier than feels sensible.',
    'Let the image DO something to the place: break it, climb it, spill on it.',
    'Put yourself in the picture. What do you feel when it happens?',
    'If an image feels dull, swap it for one that makes you laugh or wince.',
    'Keep it to one clear image per item. Clutter blurs memories.',
    'For an abstract idea, picture something concrete that sounds like it or stands for it.',
    'Check the order: does the next station follow naturally from this one?',
    'Breathe out as you move on. A calm mind forms sharper pictures.',
    'Say the item out loud once. Speaking adds another route to the memory.',
    'Turn around and look back at the last station: is the picture still there?'
  ];
  /** A sentence that ends: "A red door" becomes "A red door." so a voice stops there and the next sentence starts fresh. */
  function sentence(t) {
    t = String(t || '').trim();
    return t && !/[.!?…:;]["')\]”’»]?$/.test(t) ? t + '.' : t;
  }
  /** The items as sentences: the text, then its detail after a comma. */
  function say(items) {
    return items.map(function (i) { return sentence([i.text.trim(), i.detail.trim()].filter(Boolean).join(', ')); }).filter(Boolean).join(' ');
  }
  /** The steps of a guided walk. opts: mode (study | recall | blind), reverse, from, to. Steps are plain data the page renders and speaks. */
  function walkScript(p, opts) {
    opts = opts || {};
    var mode = WALK_MODES.some(function (m) { return m.id === opts.mode; }) ? opts.mode : 'study';
    var rt = P().route(p).filter(function (r) { return (!opts.from || r.index >= opts.from) && (!opts.to || r.index <= opts.to); });
    var total = P().route(p).length;
    if (opts.reverse) { rt = rt.slice().reverse(); }
    var every = p.settings.markEvery, linger = p.settings.lingerSec;
    var steps = [], lastZone = '', walked = 0, itemCount = 0;
    rt.forEach(function (r) { itemCount += r.station.items.length; });
    steps.push({ type: 'intro', title: p.title, stations: rt.length, items: itemCount, mode: mode, reverse: !!opts.reverse,
      say: (opts.reverse ? 'Walking ' : 'Walk ') + p.title + (opts.reverse ? ' backwards' : '') + '. ' + rt.length + ' stations. Take a breath, picture the start, and begin.' });
    rt.forEach(function (r, i) {
      if (r.zone.id !== lastZone) {
        lastZone = r.zone.id;
        steps.push({ type: 'zone', id: r.zone.id, name: r.zone.name, color: r.zone.color, notes: r.zone.notes, stations: r.zone.stations.length, say: (opts.reverse ? 'Back through ' : 'Enter ') + r.zone.name + '.' + (r.zone.notes ? ' ' + r.zone.notes : '') });
      }
      walked++;
      var items = r.station.items.map(itemOut);
      var lead = opts.reverse ? (i > 0 ? 'Turn around and walk back to ' + r.station.name + '.' : '') : r.station.leadIn;
      var name = sentence('Station ' + r.index + ' of ' + total + ': ' + r.station.name);
      var cue = mode === 'blind' ? sentence('Station ' + r.index + ': ' + r.station.name) : [name, sentence(r.station.description), sentence(lead)].filter(Boolean).join(' ');
      var said = say(items);
      var spoken = said ? 'Here you placed: ' + said : items.length ? 'Look at the pictures you placed here.' : 'Nothing is placed here yet.';
      var pictures = items.filter(function (x) { return x.image.trim(); }).map(function (x) { return sentence('Picture it: ' + x.image.trim()); }).join(' ');
      var revealText = mode === 'blind' ? '' : [spoken, mode === 'study' ? pictures : ''].filter(Boolean).join(' ');
      steps.push({
        type: 'station', id: r.station.id, number: r.index, total: total, step: walked, name: r.station.name, zone: r.zone.name, zoneColor: r.zone.color,
        description: r.station.description, lead: lead, photo: r.station.photo ? r.station.photo.data : '', items: items,
        marker: every > 0 && walked % every === 0 ? p.settings.markerImage : '', tip: walked % 3 === 0 ? WALK_TIPS[(walked / 3 - 1) % WALK_TIPS.length] : '',
        linger: mode === 'study' ? linger : Math.round(linger * 1.5), cue: cue, reveal: revealText,
        say: mode === 'study' ? [cue, revealText].filter(Boolean).join(' ') : cue
      });
    });
    steps.push({ type: 'end', say: 'You have reached the end of ' + p.title + '. Walk it again soon: the second walk is where the memory sets.' });
    return { mode: mode, reverse: !!opts.reverse, steps: steps, stations: rt.length, seconds: rt.length * linger };
  }

  // ── numbers: the Major system and the capacity planner ──────────────────────────────────────────
  var MAJOR_SOUNDS = ['s, z', 't, d, th', 'n', 'm', 'r', 'l', 'j, sh, ch, soft g', 'k, hard c, hard g, q', 'f, v, ph', 'p, b'];
  var MAJOR_SINGLE = ['sea', 'tie', 'Noah', 'ma', 'rye', 'law', 'shoe', 'cow', 'ivy', 'bee'];
  var MAJOR_PEGS = ('sauce seed sun seam zero sail sushi sock sofa soap toes toad tin dam tire doll dish duck dove tub ' +
    'nose net nun gnome owner nail inch neck knife knob mouse mat moon mummy mower mole match mug movie mop ' +
    'rose rat rain ram rower rail roach rock roof rope lace lid lion lamb layer lily leash lock leaf lip ' +
    'cheese jet chain jam cherry shell judge chick chef ship kiss cat coin comb car coal couch cake cave cap ' +
    'vase foot fan foam fire file fish fog five vibe bus boat pen bomb bear ball beach book beef pipe').split(' ');
  /** The digits a word sounds like, from its spelling (a guide: always check the SOUND, not the letters). "mother" → "314". */
  function majorDigits(word) {
    var w = String(word || '').toLowerCase().replace(/[^a-z]/g, '').replace(/(.)\1+/g, '$1');
    var out = '', i = 0, c, next;
    while (i < w.length) {
      c = w.charAt(i); next = w.charAt(i + 1);
      if (i === 0 && ((c === 'k' && next === 'n') || (c === 'g' && next === 'n') || (c === 'w' && next === 'r') || (c === 'p' && next === 's'))) { i++; continue; }
      if (c === 'b' && !next && w.charAt(i - 1) === 'm') { i++; continue; }
      if (c === 't' && next === 'c' && w.charAt(i + 2) === 'h') { out += '6'; i += 3; continue; }
      if (c === 'd' && next === 'g' && /[eiy]/.test(w.charAt(i + 2))) { out += '6'; i += 2; continue; }
      if (c === 's' && next === 'c' && /[eiy]/.test(w.charAt(i + 2))) { out += '0'; i += 2; continue; }
      if (c === 't' && next === 'h') { out += '1'; i += 2; continue; }
      if (c === 's' && next === 'h') { out += '6'; i += 2; continue; }
      if (c === 'c' && next === 'h') { out += '6'; i += 2; continue; }
      if (c === 'p' && next === 'h') { out += '8'; i += 2; continue; }
      if (c === 'c' && next === 'k') { out += '7'; i += 2; continue; }
      if (c === 'g' && next === 'h') { i += 2; continue; }
      if (c === 'q') { out += '7'; i += w.charAt(i + 1) === 'u' ? 2 : 1; continue; }
      if (c === 'x') { out += '70'; i++; continue; }
      if (c === 'c') { out += /[eiy]/.test(next) ? '0' : '7'; i++; continue; }
      if (c === 'g') { out += /[eiy]/.test(next) ? '6' : '7'; i++; continue; }
      var map = { s: '0', z: '0', t: '1', d: '1', n: '2', m: '3', r: '4', l: '5', j: '6', k: '7', f: '8', v: '8', p: '9', b: '9' };
      if (map[c]) { out += map[c]; }
      i++;
    }
    return out;
  }
  /** The consonant sounds of a number, digit by digit ("314" → [["m"], ["t","d","th"], ["r"]] as readable strings). */
  function majorEncode(number) {
    return digitsOf(number).split('').map(function (d) { return MAJOR_SOUNDS[+d]; });
  }
  /** Peg words for a number, in groups of two digits (a lone last digit gets a one-digit peg). "3141" → mat, rat. */
  function majorPegs(number, group) {
    var digits = digitsOf(number), size = group === 1 ? 1 : 2, out = [];
    for (var i = 0; i < digits.length; i += size) {
      var chunk = digits.substr(i, size);
      out.push({ digits: chunk, word: chunk.length === 2 ? MAJOR_PEGS[+chunk] : MAJOR_SINGLE[+chunk] });
    }
    return out;
  }
  /** How big a palace a list needs. → {items, perStation, stations, rooms, palaces, advice[]} */
  function plan(itemCount, opts) {
    opts = opts || {};
    var items = Math.max(0, Math.round(itemCount) || 0);
    var per = Math.max(1, Math.min(6, Math.round(opts.perStation) || 1));
    var perRoom = Math.max(3, Math.min(12, Math.round(opts.perRoom) || 7));
    var stations = Math.ceil(items / per), rooms = Math.ceil(stations / perRoom), palaces = Math.ceil(stations / 40);
    var advice = [];
    if (!items) { advice.push('Count the things you need to remember first.'); }
    if (per > 3) { advice.push('More than 3 items per station blurs the images. Add stations instead.'); }
    if (per === 1 && items > 60) { advice.push('One item per station is the most reliable, but ' + stations + ' stations is a lot to prepare. Two per station halves the work.'); }
    if (palaces > 1) { advice.push('That is more than one palace: ' + palaces + ' palaces of about ' + Math.ceil(stations / palaces) + ' stations each are easier to hold than one giant one.'); }
    if (rooms > 0) { advice.push('Spread the ' + stations + ' stations over ' + rooms + ' room' + (rooms === 1 ? '' : 's') + ' of about ' + Math.ceil(stations / rooms) + '.'); }
    return { items: items, perStation: per, stations: stations, rooms: rooms, palaces: palaces, advice: advice };
  }

  return {
    __v: 1, DAY_MS: DAY_MS, STAGES: STAGES, MODES: MODES, WALK_MODES: WALK_MODES, WALK_TIPS: WALK_TIPS, MAJOR_PEGS: MAJOR_PEGS, MAJOR_SINGLE: MAJOR_SINGLE, MAJOR_SOUNDS: MAJOR_SOUNDS,
    makeRng: makeRng, shuffle: shuffle, dayKey: dayKey, addDays: addDays,
    gradeStation: gradeStation, state: state, reviewStation: reviewStation, queue: queue, counts: counts, forecast: forecast, mastery: mastery, streak: streak,
    recordSession: recordSession, retention: retention,
    normalizeAnswer: normalizeAnswer, similar: similar, matchAnswer: matchAnswer, gradeFromMatch: gradeFromMatch,
    buildDrill: buildDrill, compareRecall: compareRecall, gradesFromRecall: gradesFromRecall, walkScript: walkScript, sentence: sentence, say: say,
    majorDigits: majorDigits, majorEncode: majorEncode, majorPegs: majorPegs, plan: plan
  };
}));
