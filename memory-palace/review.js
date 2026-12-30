/*
 * 🏛 Memory palace — the review (browser). Classic script (window.PalaceReview), also module.exports for the pure parts.
 * Retrieval practice: the station or the item comes first, your memory second, then the palace shows the answer and you grade yourself
 * (Again / Hard / Good / Easy; the typed answer suggests one). Every answer moves that station's own spaced-review schedule through
 * SNEPalaceLearn.reviewStation(); the session is counted in the palace's stats. Nine drills (forwards, backwards, shuffled, item →
 * station, number → item, neighbours, meaning, mixed, a blank page), either "what is due" or "anything". A retired palace asks for no
 * reviews. Text goes in with textContent only. Own code.
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, P = root.SNEPalace, L = root.SNEPalaceLearn;
  var h = D.h, clear = D.clear;

  var GRADES = [
    { id: 'again', key: '1', label: 'Again', blurb: 'I forgot it' },
    { id: 'hard', key: '2', label: 'Hard', blurb: 'Slow or unsure' },
    { id: 'good', key: '3', label: 'Good', blurb: 'I knew it' },
    { id: 'easy', key: '4', label: 'Easy', blurb: 'Instant' }
  ];
  var COUNTS = [
    { v: 0, label: 'As many as the drill gives' },
    { v: 5, label: '5 questions' },
    { v: 10, label: '10 questions' },
    { v: 20, label: '20 questions' }
  ];

  // ── pure helpers ────────────────────────────────────────────────────────────────────────────────
  function pick(list, id) { for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } } return list[0]; }
  function clamp(n, lo, hi) { n = +n; if (!isFinite(n)) { n = lo; } return Math.max(lo, Math.min(hi, Math.round(n))); }
  function msgOf(e) { return e && e.message ? e.message : String(e || ''); }
  function isGood(g) { return g === 'good' || g === 'easy'; }

  /** The route entries inside from–to that hold at least one item with words. */
  function withWords(p, from, to) {
    return P.route(p).filter(function (r) {
      if (from && r.index < from) { return false; }
      if (to && r.index > to) { return false; }
      return r.station.items.some(function (i) { return String(i.text || '').trim() !== ''; });
    });
  }
  /**
   * The questions of one review. o: mode (see SNEPalaceLearn.MODES), source ('due' = the schedule's queue, 'all' = any station;
   * a blank-page drill is always 'all'), count (0 = what the drill gives), newPerSession, from, to, hints, rng.
   * → {mode, source, from, to, questions, stations, queue, reason ('' | empty | nothing-due | no-words)}
   */
  function plan(p, ms, o) {
    o = o || {};
    var mode = pick(L.MODES, o.mode).id;
    var total = P.route(p).length;
    var source = mode === 'free' || mode === 'route-click' || o.source === 'all' ? 'all' : 'due';
    var a = clamp(o.from == null || o.from === '' ? 1 : o.from, 1, Math.max(1, total)), b = clamp(o.to == null || o.to === '' ? total : o.to, 1, Math.max(1, total));
    if (a > b) { var t = a; a = b; b = t; }
    var out = { mode: mode, source: source, from: a, to: b, questions: [], stations: 0, queue: [], reason: '' };
    if (!total) { out.reason = 'empty'; return out; }
    var drill = { count: o.count > 0 ? o.count : 0, hints: o.hints !== false, rng: o.rng };
    if (source === 'due') {
      out.queue = L.queue(p, ms, { newPerSession: o.newPerSession == null ? 5 : o.newPerSession });
      if (!out.queue.length) { out.reason = 'nothing-due'; return out; }
      drill.stationIds = out.queue.map(function (r) { return r.station.id; });
    } else {
      drill.from = a; drill.to = b;
      if (mode !== 'route-click' && mode !== 'picture' && !withWords(p, a, b).length) { out.reason = 'no-words'; return out; }
    }
    out.questions = L.buildDrill(p, mode, drill);
    if (!out.questions.length) { out.reason = mode === 'route-click' ? 'no-route' : mode === 'picture' ? 'no-pictures' : 'no-words'; return out; }
    var seen = {};
    out.questions.forEach(function (q) { if (q.stationId) { seen[q.stationId] = true; } });
    out.stations = q0(out, seen, p, a, b);
    return out;
  }
  function q0(out, seen, p, a, b) {
    if (out.mode === 'route-click') { return out.questions[0] && out.questions[0].order ? out.questions[0].order.length : 0; }
    return out.mode === 'free' ? withWords(p, a, b).length : Object.keys(seen).length;
  }

  /** What a typed answer earns. → {auto, ok, match, suggested}. A "meaning" question is checked by the person, so nothing is suggested. */
  function evaluate(q, typed, skipped) {
    if (skipped) { return { auto: true, ok: false, skipped: true, match: null, suggested: 'again' }; }
    if (q.check === 'self') { return { auto: false, ok: null, match: null, suggested: null }; }
    var m = L.matchAnswer(typed, q.expected, { all: q.check !== 'any' });
    return { auto: true, ok: m.ok, match: m, suggested: L.gradeFromMatch(m) };
  }
  function verdictOf(ev) {
    if (ev.skipped) { return 'Skipped'; }
    if (!ev.auto) { return 'Check yourself'; }
    if (ev.ok) { return 'Correct'; }
    return ev.match && ev.match.score >= 0.5 ? 'Partly right' : 'Not quite';
  }
  /** Grade key → grade id ("1" … "4"), else ''. */
  function gradeOfKey(k) { for (var i = 0; i < GRADES.length; i++) { if (GRADES[i].key === k) { return GRADES[i].id; } } return ''; }

  /**
   * The totals of a session. results: {q, grade, ok, ms, skipped} for a question, or {q, grades: {stationId: grade}, info: {stationId: {number, name}}}
   * for a blank-page drill. → {answered, correct, pct, byGrade, missed [{stationId, number, name}]}
   */
  function summarize(results) {
    var by = { again: 0, hard: 0, good: 0, easy: 0 }, answered = 0, correct = 0, missed = [], seen = {};
    function miss(id, number, name) { if (!seen[id]) { seen[id] = true; missed.push({ stationId: id, number: number, name: name }); } }
    (results || []).forEach(function (r) {
      if (r.grades) {
        Object.keys(r.grades).forEach(function (id) {
          var g = r.grades[id], info = (r.info && r.info[id]) || { number: 0, name: '' };
          by[g] = (by[g] || 0) + 1; answered++;
          if (isGood(g)) { correct++; } else { miss(id, info.number, info.name); }
        });
      } else if (r.grade) {
        by[r.grade] = (by[r.grade] || 0) + 1; answered++;
        if (isGood(r.grade)) { correct++; } else if (r.q && r.q.stationId) { miss(r.q.stationId, r.q.number, r.q.reveal ? r.q.reveal.station : ''); }
      }
    });
    return { answered: answered, correct: correct, pct: answered ? Math.round(correct / answered * 100) : 0, byGrade: by, missed: missed };
  }
  /** What to do after a review: walk the stations that slipped, else look at the progress. */
  function adviceAfter(sum) {
    if (!sum.answered) { return { action: 'setup', label: 'Change the review', text: 'Nothing was answered, so nothing changed.' }; }
    if (sum.missed.length) {
      return { action: 'walk', stationId: sum.missed[0].stationId, label: 'Walk from the first missed station',
        text: sum.pct < 50
          ? 'Many stations slipped. Walk them again slowly, make each picture bigger, stranger and louder, then review once more tomorrow.'
          : 'A few stations slipped. Walk them once more and make the pictures there bigger and stranger; the schedule brings them back soon.' };
    }
    return { action: 'progress', label: 'See your progress', text: 'Everything was right. The schedule will bring each station back just before you would forget it. Try a backwards or shuffled drill next time.' };
  }
  function durText(sec) {
    sec = Math.max(0, Math.round(sec));
    if (sec < 60) { return sec + (sec === 1 ? ' second' : ' seconds'); }
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + (m === 1 ? ' minute' : ' minutes') + (s ? ' ' + s + (s === 1 ? ' second' : ' seconds') : '');
  }

  // ── the view ────────────────────────────────────────────────────────────────────────────────────
  function card(title, kids) { return h('section', { class: 'pal-card' }, [h('h3', { class: 'pal-h', text: title })].concat(kids)); }

  /**
   * render(host, app, opts) → {destroy, start, check, skip, grade, state}.
   * opts: mode (a drill id), source ('due' | 'all'), count, autostart.
   */
  function render(host, app, opts) {
    opts = opts || {};
    var doc = root.document;
    var p0 = app.palace();
    var total0 = p0 ? P.route(p0).length : 0;
    var W = {
      phase: 'setup', dead: false, palaceId: p0 ? p0.id : '',
      mode: pick(L.MODES, opts.mode || app.pref('reviewMode', 'forward')).id,
      source: (opts.source || app.pref('reviewSource', 'due')) === 'all' ? 'all' : 'due',
      count: opts.count != null ? clamp(opts.count, 0, 50) : clamp(app.pref('reviewCount', 0), 0, 50),
      newPer: clamp(app.pref('reviewNew', 5), 0, 30), hints: app.pref('reviewHints', true) !== false,
      from: 1, to: total0, plan: null, qs: [], i: 0, results: [], checked: false, ev: null, typed: '', skipped: false,
      free: null, grades: null, qStart: 0, startMs: 0, endMs: 0, recorded: false, refs: {}
    };
    var wrap = h('div', { class: 'pal-review' });
    host.appendChild(wrap);
    var offChange = null;

    function cur() { return W.qs[W.i] || null; }
    function savePrefs() { app.setPref({ reviewMode: W.mode, reviewSource: W.source, reviewCount: W.count, reviewNew: W.newPer, reviewHints: W.hints }); }
    function planNow() {
      var p = app.palace();
      return p ? plan(p, app.now(), { mode: W.mode, source: W.source, count: W.count, newPerSession: W.newPer, from: W.from, to: W.to, hints: W.hints }) : null;
    }
    function focusIf(n) { if (n && typeof n.focus === 'function') { try { n.focus(); } catch (e) { /* not focusable here */ } } }

    function bringBack() {
      var p = app.palace();
      if (!p) { return; }
      if (root.PalaceLibrary && root.PalaceLibrary.setRetired) { root.PalaceLibrary.setRetired(app, p.id, false); return; }
      app.update(P.unretire(p), { label: 'Bring the palace back', structural: true });
    }

    // ── the setup screen ────────────────────────────────────────────────────────────────────────
    function tile(kind, n, label) { return h('div', { class: 'pal-tile', 'data-kind': kind }, [h('b', { text: String(n) }), h('span', { text: label })]); }
    function drawSetup() {
      var p = app.palace();
      W.phase = 'setup'; W.refs = {};
      clear(wrap); wrap.className = 'pal-review pal-review-setup'; wrap.setAttribute('data-phase', 'setup');
      if (!p) { return; }
      var total = P.route(p).length, R = W.refs;
      wrap.appendChild(h('h2', { class: 'pal-h', text: 'Review' }));
      if (!total) {
        wrap.appendChild(h('div', { class: 'pal-empty' }, [
          h('p', { text: 'There is nothing to review yet. Add a room and a few stations with pictures in the editor first.' }),
          D.btn('Open the editor', { variant: 'primary', id: 'pal-rev-editor', onClick: function () { app.go('build'); } })]));
        return;
      }
      if (p.status === 'retired') {
        wrap.appendChild(h('div', { class: 'pal-callout', role: 'status' }, [h('b', { text: '💤 Retired. ' }),
          'A retired palace asks for no reviews, so its schedule is paused. Bring it back to review it again; the old schedule is kept. ',
          D.btn('Bring it back', { size: 'sm', variant: 'primary', id: 'pal-rev-unretire', onClick: bringBack })]));
        wrap.appendChild(h('div', { class: 'pal-row' }, [D.btn('Walk it instead', { id: 'pal-rev-walk', onClick: function () { app.go('walk'); } }),
          D.btn('Back to the editor', { id: 'pal-rev-editor', onClick: function () { app.go('build'); } })]));
        return;
      }
      var c = L.counts(p, app.now());
      wrap.appendChild(h('p', { class: 'pal-muted', text: 'Retrieval is what makes memory last: answer from memory first, look second, then say how it went. Each answer moves that station\'s own schedule.' }));
      wrap.appendChild(h('div', { class: 'pal-tiles' }, [tile('due', c.due, 'due now'), tile('new', c.new, 'not learned yet'), tile('learning', c.learning, 'learning'),
        tile('young', c.young, 'young'), tile('mature', c.mature, 'mature'), tile('total', c.total, 'stations with items')]));

      // what to review
      R.sources = {};
      var srcRow = h('div', { class: 'pal-row', role: 'group', 'aria-label': 'What to review' });
      [{ id: 'due', label: '📅 What is due', title: 'The stations the schedule says it is time for, plus a few new ones.' },
       { id: 'all', label: '🗺 Anything', title: 'Any station, any range. An early good answer is practice only and does not move the schedule.' }].forEach(function (s) {
        var b = D.btn(s.label, { pressed: W.source === s.id, title: s.title, onClick: function () { W.source = s.id; paintSetup(); } });
        b.setAttribute('data-source', s.id);
        R.sources[s.id] = b; srcRow.appendChild(b);
      });
      R.sourceNote = h('p', { class: 'pal-hint pal-muted' });
      R.newPer = h('input', { type: 'number', class: 'sne-input', id: 'pal-rev-new', min: '0', max: '30', step: '1', value: String(W.newPer), 'aria-label': 'New stations per session' });
      R.newPer.addEventListener('change', function () { W.newPer = clamp(R.newPer.value, 0, 30); R.newPer.value = String(W.newPer); paintSetup(); });
      R.from = h('input', { type: 'number', class: 'sne-input', id: 'pal-rev-from', min: '1', max: String(total), step: '1', value: String(W.from), 'aria-label': 'First station' });
      R.to = h('input', { type: 'number', class: 'sne-input', id: 'pal-rev-to', min: '1', max: String(total), step: '1', value: String(W.to), 'aria-label': 'Last station' });
      function range() {
        var a = clamp(R.from.value, 1, total), b = clamp(R.to.value, 1, total);
        if (a > b) { var t = a; a = b; b = t; }
        W.from = a; W.to = b; R.from.value = String(a); R.to.value = String(b); paintSetup();
      }
      R.from.addEventListener('change', range); R.to.addEventListener('change', range);
      R.rangeBox = h('div', { class: 'pal-row' }, [
        h('div', { class: 'pal-field' }, [h('label', { for: 'pal-rev-from', text: 'From station' }), R.from]),
        h('div', { class: 'pal-field' }, [h('label', { for: 'pal-rev-to', text: 'To station' }), R.to])]);
      R.newBox = h('div', { class: 'pal-field' }, [h('label', { for: 'pal-rev-new', text: 'New stations in a session' }), R.newPer,
        h('span', { class: 'pal-hint', text: 'Five a session is gentle; the due ones always come first.' })]);
      wrap.appendChild(card('What do you want to review?', [srcRow, R.sourceNote, R.newBox, R.rangeBox]));

      // which drill
      var modes = h('div', { class: 'pal-modes', role: 'group', 'aria-label': 'Drill' });
      R.modes = {};
      L.MODES.forEach(function (m) {
        var b = h('button', { type: 'button', class: 'pal-mode', 'data-mode': m.id, 'aria-pressed': String(W.mode === m.id) }, [h('b', { text: m.icon + ' ' + m.label }), h('span', { text: m.blurb })]);
        b.addEventListener('click', function () { W.mode = m.id; paintSetup(); });
        R.modes[m.id] = b; modes.appendChild(b);
      });
      R.count = h('select', { class: 'sne-input', id: 'pal-rev-count', 'aria-label': 'How many questions' }, COUNTS.map(function (x) { return h('option', { value: String(x.v), text: x.label }); }));
      R.count.value = String(W.count);
      R.count.addEventListener('change', function () { W.count = clamp(R.count.value, 0, 50); paintSetup(); });
      R.hints = h('input', { type: 'checkbox', id: 'pal-rev-hints', checked: W.hints });
      R.hints.addEventListener('change', function () { W.hints = R.hints.checked; paintSetup(); });
      R.hintsField = h('div', { class: 'pal-field' }, [h('label', { class: 'pal-row' }, [R.hints, h('span', { text: 'Show the room and the description of the station as a hint' })]),
        h('span', { class: 'pal-hint', text: 'Turn the hint off once the route is solid; it is the harder way.' })]);
      wrap.appendChild(card('How do you want to be asked?', [modes,
        h('div', { class: 'pal-field' }, [h('label', { for: 'pal-rev-count', text: 'How many' }), R.count]), R.hintsField]));

      R.summary = h('p', { class: 'pal-lab', role: 'status', 'aria-live': 'polite' });
      R.warn = h('div', { class: 'pal-callout', role: 'status', hidden: true });
      R.start = D.btn('▶ Start the review', { variant: 'primary', id: 'pal-rev-start', onClick: start });
      wrap.appendChild(h('div', { class: 'pal-card' }, [R.summary, R.warn, h('div', { class: 'pal-row' }, [R.start,
        D.btn('Walk instead', { id: 'pal-rev-walk', onClick: function () { app.go('walk'); } }),
        D.btn('Back to the editor', { id: 'pal-rev-editor', onClick: function () { app.go('build'); } })])]));
      paintSetup();
    }
    function paintSetup() {
      var R = W.refs, p = app.palace();
      if (!R.summary || !p) { return; }
      var free = W.mode === 'free', route = W.mode === 'route-click', all = free || route, source = all ? 'all' : W.source;
      Object.keys(R.sources).forEach(function (k) {
        R.sources[k].setAttribute('aria-pressed', String(source === k));
        R.sources[k].disabled = all;
      });
      R.hintsField.hidden = W.mode === 'map' || route || free;
      Object.keys(R.modes).forEach(function (k) { R.modes[k].setAttribute('aria-pressed', String(W.mode === k)); });
      R.newBox.hidden = source !== 'due';
      R.rangeBox.hidden = source !== 'all';
      R.sourceNote.textContent = free ? 'A blank-page drill compares your whole list with the palace, so it always works on a range of stations.'
        : route ? 'Clicking the route is practice: it always works on a range of stations and changes no schedule.'
        : (source === 'due' ? 'The stations whose schedule says it is time, most overdue first, then a few new ones.'
          : 'Any station inside the range. A good answer before a station is due is practice only: it is logged but the schedule does not move.');
      var pl = planNow();
      R.warn.hidden = true;
      if (pl.reason === 'nothing-due') {
        var c = L.counts(p, app.now());
        R.summary.textContent = 'Nothing is due right now.' + (c.next24h ? ' ' + D.plural(c.next24h, 'station') + ' fall due within a day.' : '');
        R.warn.hidden = false;
        R.warn.textContent = 'You are up to date. Pick "Anything" to practise without moving the schedule, or walk the palace.';
        R.start.disabled = true;
        return;
      }
      if (pl.reason) {
        R.summary.textContent = pl.reason === 'no-route' ? 'The route needs at least two stations in this range.'
          : pl.reason === 'no-pictures' ? 'There is no picture to ask about in this range.' : 'There is nothing to ask about in this range.';
        R.warn.hidden = false;
        R.warn.textContent = pl.reason === 'no-route' ? 'Widen the range, or add stations to the route in the editor.'
          : pl.reason === 'no-pictures' ? 'Give an item a picture (or a station a photo) in the editor first. Items with a picture and words are asked; so is every station photo.'
          : 'Stations need at least one item with words before they can be reviewed.';
        R.start.disabled = true;
        return;
      }
      R.start.disabled = false;
      var m = pick(L.MODES, W.mode);
      R.summary.textContent = m.label + ': ' + (free ? 'one blank page for ' + D.plural(pl.stations, 'station') : route ? 'click ' + D.plural(pl.stations, 'station') + ' in walking order' : D.plural(pl.questions.length, 'question') + ' about ' + D.plural(pl.stations, 'station'))
        + (source === 'due' ? ' (' + pl.queue.filter(function (r) { return r.state === 'due'; }).length + ' due, ' + pl.queue.filter(function (r) { return r.state === 'new'; }).length + ' new).' : '.');
    }

    // ── a question ──────────────────────────────────────────────────────────────────────────────
    function start() {
      var pl = planNow();
      if (!pl || !pl.questions.length) { app.toast('There is nothing to ask about.', 'warning'); return; }
      savePrefs();
      W.plan = pl; W.qs = pl.questions; W.i = 0; W.results = []; W.recorded = false; W.startMs = app.now(); W.endMs = 0; W.palaceId = app.palace().id;
      W.phase = 'run';
      drawQuestion();
    }
    function drawQuestion() {
      var q = cur(), R = W.refs = {}, n = W.qs.length;
      W.checked = false; W.ev = null; W.typed = ''; W.skipped = false; W.free = null; W.grades = null; W.qStart = app.now();
      clear(wrap); wrap.className = 'pal-review pal-review-run'; wrap.setAttribute('data-phase', 'run');
      var pct = Math.round(W.i / n * 100);
      R.progress = h('div', { class: 'pal-progress', role: 'progressbar', 'aria-label': 'Progress through the review', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, [h('i')]);
      R.progress.firstChild.style.setProperty('--v', String(pct));
      wrap.appendChild(R.progress);
      if (q.type === 'route-click') { return drawRoute(q); }
      var free = q.type === 'free';
      R.input = free
        ? h('textarea', { class: 'sne-input', id: 'pal-rev-input', rows: '10', 'aria-label': 'Your list, one item per line', placeholder: 'One item per line, in order' })
        : h('input', { type: 'text', class: 'sne-input', id: 'pal-rev-input', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your answer' });
      R.check = D.btn(free ? 'Compare with the palace' : 'Check', { variant: 'primary', id: 'pal-rev-check', title: free ? 'Ctrl+Enter' : 'Enter', onClick: check });
      R.skip = free ? null : D.btn('I don\'t know', { id: 'pal-rev-skip', onClick: skip });
      R.stop = D.btn('■ End', { id: 'pal-rev-stop', title: 'End the review (Esc)', onClick: stopReview });
      R.after = h('div', { class: 'pal-stack', 'aria-live': 'polite' });
      var kids = [
        h('div', { class: 'pal-lab', text: free ? 'Blank page' : 'Question ' + (W.i + 1) + ' of ' + n }),
        h('h2', { class: 'pal-q-prompt', text: q.prompt })
      ];
      if (q.hint) { kids.push(h('p', { class: 'pal-q-hint', text: q.hint })); }
      var vis = visualFor(q);
      if (vis) { kids.splice(2, 0, vis); }
      kids.push(R.input, h('div', { class: 'pal-row' }, [R.check, R.skip, R.stop]), R.after);
      wrap.appendChild(h('div', { class: 'pal-q', 'data-type': q.type }, kids));
      app.announce(free ? q.prompt : 'Question ' + (W.i + 1) + ' of ' + n + '. ' + q.prompt);
      focusIf(R.input);
    }
    /** The picture a question shows instead of words: an item's picture, a station photo, or a floor plan with one lit spot. */
    function visualFor(q) {
      var A = root.PalaceArtUI, p = app.palace();
      if (q.type === 'picture-to-item' && q.art && A) { return h('div', { class: 'pal-q-art' }, [A.tile(q.art, { size: 140 })]); }
      if (q.type === 'photo-to-items' && q.photo) { return h('img', { class: 'pal-q-photo', src: q.photo, alt: 'A photo of one station. Its name is hidden.' }); }
      if (q.type === 'map-to-item' && root.PalaceMap && p) {
        var m = root.PalaceMap.create({ blind: true, static: true, label: 'Floor plan with every name hidden. One station is lit.' });
        m.set(p, { here: q.here });
        return h('div', { class: 'pal-q-map' }, [m.el]);
      }
      return null;
    }
    function revealBlock(q) {
      var r = q.reveal, A = root.PalaceArtUI;
      if (!r) { return null; }
      var kids = [h('b', { text: 'Station ' + r.number + ' — ' + r.station + (r.zone ? ' (' + r.zone + ')' : '') })];
      if (r.description) { kids.push(h('div', { class: 'pal-muted', text: r.description })); }
      if (r.items.length) {
        kids.push(h('ul', {}, r.items.map(function (i) {
          var li = [];
          if (i.art && A) { li.push(A.tile(i.art, { size: 28 })); }
          li.push(h('span', { text: i.text + (i.detail ? ' — ' + i.detail : '') + (i.image ? ' · ' + i.image : '') }));
          return h('li', {}, li);
        })));
      }
      return h('div', { class: 'pal-reveal' }, kids);
    }

    // ── click the route on a floor plan without names ───────────────────────────────────────────
    function drawRoute(q) {
      var p = app.palace(), R = W.refs, order = q.order, N = order.length;
      var S = { step: 0, wrong: 0, mistakes: {}, reveal: {}, trail: [], done: false, flash: null };
      order.forEach(function (o) { S.mistakes[o.id] = 0; });
      R.status = h('p', { class: 'pal-lab', role: 'status', 'aria-live': 'polite' });
      R.stop = D.btn('■ End', { id: 'pal-rev-stop', title: 'End the review (Esc)', onClick: stopReview });
      R.show = D.btn('🔎 Show me this one', { id: 'pal-rev-route-show', title: 'Reveals the next station and counts it as missed', onClick: showNext });
      R.finish = D.btn('Finish', { variant: 'primary', id: 'pal-rev-route-done', onClick: doneRoute });
      R.finish.hidden = true;
      R.map = root.PalaceMap.create({ blind: true, label: 'Floor plan with every name hidden. Click the stations in the order you walk them.', onSelect: clickStation });
      wrap.appendChild(h('div', { class: 'pal-q', 'data-type': 'route-click' }, [
        h('div', { class: 'pal-lab', text: 'Click the route' }), h('h2', { class: 'pal-q-prompt', text: q.prompt }),
        h('div', { class: 'pal-q-map' }, [R.map.el]), R.status, h('div', { class: 'pal-row' }, [R.show, R.finish, R.stop])]));
      function paint(flash) {
        S.flash = flash || null;
        R.map.set(app.palace() || p, { reveal: S.reveal, trail: S.trail, flash: S.flash });
        R.status.textContent = S.done ? 'Done. ' + N + ' of ' + N + ' stations, ' + D.plural(S.wrong, 'mistake') + '.'
          : 'Station ' + (S.step + 1) + ' of ' + N + ' · ' + D.plural(S.wrong, 'mistake');
        R.show.hidden = S.done; R.finish.hidden = !S.done;
      }
      function advance(id, flash) {
        S.reveal[id] = true; S.trail.push(id); S.step++;
        if (S.step >= N) { S.done = true; app.announce('Route finished with ' + D.plural(S.wrong, 'mistake') + '.'); }
        paint(flash);
        if (S.done) { focusIf(R.finish); }
      }
      function clickStation(id) {
        if (W.dead || W.phase !== 'run' || S.done || S.reveal[id]) { return; }
        var want = order[S.step];
        if (id === want.id) { app.announce('Right. Station ' + want.number + '.'); advance(id, { id: id, kind: 'good' }); }
        else { S.mistakes[want.id]++; S.wrong++; app.announce('Not that one.'); paint({ id: id, kind: 'bad' }); }
      }
      function showNext() {
        if (W.dead || W.phase !== 'run' || S.done) { return; }
        var want = order[S.step];
        S.mistakes[want.id] += 2; S.wrong++;
        advance(want.id, { id: want.id, kind: 'bad' });
      }
      function doneRoute() {
        if (W.dead || W.phase !== 'run' || !S.done || W.recordedRoute) { return; }
        W.recordedRoute = true;
        var grades = {}, info = {};
        order.forEach(function (o) { var m = S.mistakes[o.id]; grades[o.id] = m === 0 ? 'good' : m === 1 ? 'hard' : 'again'; info[o.id] = { number: o.number, name: o.name }; });
        W.results.push({ q: q, grades: grades, info: info, route: true });
        W.recordedRoute = false;
        finish();
      }
      paint();
      app.announce(q.prompt);
      W.route = { click: clickStation, show: showNext, done: doneRoute, state: function () { return { step: S.step, wrong: S.wrong, done: S.done, mistakes: S.mistakes }; } };
    }
    function expectedText(q) {
      if (q.check === 'any') { return 'Station ' + q.number + (q.reveal ? ': ' + q.reveal.station : ''); }
      return q.expected.join(', ');
    }
    function showAnswer() {
      var q = cur(), R = W.refs, ev = W.ev;
      R.input.readOnly = true;
      R.check.hidden = true;
      if (R.skip) { R.skip.hidden = true; }
      var kids = [h('b', { text: (ev.ok === true ? '✓ ' : ev.ok === false ? '✗ ' : '') + verdictOf(ev) })];
      kids.push(h('div', { text: 'Expected: ' + expectedText(q) }));
      if (ev.match && ev.match.extra.length && !ev.ok) { kids.push(h('div', { class: 'pal-muted', text: 'You also wrote: ' + ev.match.extra.join(', ') })); }
      var ans = h('div', { class: 'pal-answer', role: 'status', 'data-ok': ev.ok === null ? 'unknown' : String(ev.ok) }, kids);
      R.after.appendChild(ans);
      var rv = revealBlock(q);
      if (rv) { R.after.appendChild(rv); }
      var bar = h('div', { class: 'pal-grades', role: 'group', 'aria-label': 'How did it go?' });
      R.grades = {};
      GRADES.forEach(function (g) {
        var b = h('button', { type: 'button', class: 'pal-grade', id: 'pal-rev-grade-' + g.id, 'data-g': g.id, 'data-suggest': String(ev.suggested === g.id), title: g.blurb + ' (' + g.key + ')' },
          [h('b', { text: g.label }), h('span', { text: g.blurb + ' · ' + g.key })]);
        b.addEventListener('click', function () { grade(g.id); });
        R.grades[g.id] = b; bar.appendChild(b);
      });
      R.after.appendChild(h('p', { class: 'pal-lab', text: ev.suggested ? 'Say how it went. The highlighted grade is suggested; Enter takes it.' : 'Say how it went.' }));
      R.after.appendChild(bar);
      app.announce(verdictOf(ev) + '. Expected: ' + expectedText(q));
      focusIf(R.grades[ev.suggested] || R.grades.good);
    }
    function check() {
      if (W.dead || W.phase !== 'run' || W.checked) { return; }
      var q = cur(), typed = W.refs.input.value;
      W.typed = typed;
      if (q.type === 'free') { return checkFree(typed); }
      W.checked = true; W.ev = evaluate(q, typed, false);
      showAnswer();
    }
    function skip() {
      if (W.dead || W.phase !== 'run' || W.checked || !cur() || cur().type === 'free') { return; }
      W.checked = true; W.skipped = true; W.typed = '';
      W.ev = evaluate(cur(), '', true);
      showAnswer();
    }
    function grade(g) {
      if (W.dead || W.phase !== 'run' || !W.checked || cur().type === 'free' || !GRADES.some(function (x) { return x.id === g; })) { return; }
      var q = cur(), now = app.now(), p = app.palace();
      var ms = Math.max(0, now - W.qStart);
      if (p && q.stationId) { app.update(L.reviewStation(p, q.stationId, g, now, { ms: ms, drill: W.mode }), { progress: true, source: 'review', label: 'Review' }); }
      W.results.push({ q: q, typed: W.typed, grade: g, ok: isGood(g), ms: ms, skipped: W.skipped });
      W.i++;
      if (W.i >= W.qs.length) { finish(); } else { drawQuestion(); }
    }

    // ── a blank page ────────────────────────────────────────────────────────────────────────────
    function checkFree(typed) {
      var p = app.palace(), R = W.refs;
      W.checked = true;
      W.free = L.compareRecall(p, typed, { from: W.from, to: W.to });
      W.grades = L.gradesFromRecall(W.free);
      R.input.readOnly = true; R.check.hidden = true;
      var f = W.free, kids = [h('b', { text: f.found + ' of ' + f.total + ' items found' }),
        h('div', { text: f.found ? Math.round(f.orderScore * 100) + '% of them came out in the right order.' : 'Nothing matched yet.' })];
      if (f.missing.length) { kids.push(h('div', { class: 'pal-lab', text: 'Missing' }), h('ul', {}, f.missing.map(function (m) { return h('li', { text: 'Station ' + m.index + ' (' + m.station + '): ' + m.text }); }))); }
      if (f.extra.length) { kids.push(h('div', { class: 'pal-lab', text: 'Not in the palace' }), h('ul', {}, f.extra.map(function (x) { return h('li', { text: x }); }))); }
      R.after.appendChild(h('div', { class: 'pal-answer', role: 'status', 'data-ok': String(f.found === f.total && f.total > 0) }, kids));
      R.after.appendChild(h('p', { class: 'pal-muted', text: 'Each station is graded from what you found: all of its items = good, some = hard, none = again.' }));
      R.save = D.btn('Save and finish', { variant: 'primary', id: 'pal-rev-save', onClick: saveFree });
      R.after.appendChild(h('div', { class: 'pal-row' }, [R.save]));
      app.announce('You found ' + f.found + ' of ' + f.total + ' items.');
      focusIf(R.save);
    }
    function saveFree() {
      if (W.dead || W.phase !== 'run' || !W.free || W.recordedFree) { return; }
      W.recordedFree = true;
      var ids = Object.keys(W.grades), now = app.now(), info = {}, per = ids.length ? Math.max(0, Math.round((now - W.qStart) / ids.length)) : 0;
      ids.forEach(function (id) {
        var p = app.palace(), hit = P.find(p, id);
        info[id] = { number: P.numberOf(p, id), name: hit && hit.station ? hit.station.name : '' };
        app.update(L.reviewStation(p, id, W.grades[id], now, { ms: per, drill: 'free' }), { progress: true, source: 'review', label: 'Review' });
      });
      W.results.push({ q: cur(), typed: W.typed, grades: W.grades, info: info, free: W.free });
      W.recordedFree = false;
      finish();
    }

    // ── the end ─────────────────────────────────────────────────────────────────────────────────
    function recordSession() {
      if (W.recorded) { return; }
      W.recorded = true;
      var sum = summarize(W.results);
      var p = app.palace();
      if (sum.answered && p && p.id === W.palaceId) { app.update(L.recordSession(p, app.now(), { reviewed: sum.answered, correct: sum.correct }), { progress: true, source: 'review', label: 'Review' }); }
    }
    function finish() {
      recordSession();
      W.phase = 'end'; W.endMs = app.now();
      drawEnd();
    }
    function stopReview() {
      if (W.dead || W.phase !== 'run') { return; }
      if (W.results.length) { finish(); } else { drawSetup(); }
    }
    function toSetup() { drawSetup(); }
    function drawEnd() {
      var p = app.palace(), sum = summarize(W.results), adv = adviceAfter(sum);
      clear(wrap); wrap.className = 'pal-review pal-review-end'; wrap.setAttribute('data-phase', 'end');
      var secs = (W.endMs - W.startMs) / 1000;
      var chips = GRADES.map(function (g) { return h('span', { class: 'pal-chip', 'data-kind': g.id === 'again' ? 'bad' : g.id === 'hard' ? 'warn' : 'good', text: g.label + ' ' + sum.byGrade[g.id] }); });
      var kids = [
        h('h2', { text: sum.answered ? 'Review done' : 'Review ended' }),
        h('b', { class: 'big', text: sum.answered ? sum.pct + '%' : '–' }),
        h('p', { text: sum.answered ? sum.correct + ' of ' + sum.answered + ' right in ' + durText(secs) + '.' : 'Nothing was answered.' }),
        h('div', { class: 'pal-row', style: { justifyContent: 'center' } }, chips)
      ];
      if (sum.missed.length) {
        kids.push(h('div', { class: 'pal-lab', text: 'These stations slipped' }),
          h('ul', { class: 'pal-missed', style: { display: 'inline-block', textAlign: 'left' } }, sum.missed.map(function (m) { return h('li', { text: 'Station ' + m.number + (m.name ? ': ' + m.name : '') }); })));
      }
      if (p && sum.answered) {
        var c = L.counts(p, app.now());
        kids.push(h('p', { class: 'pal-muted', text: c.due ? D.plural(c.due, 'station') + ' still due.' : 'Nothing else is due now' + (c.next24h ? '; ' + D.plural(c.next24h, 'station') + ' fall due within a day.' : '.') }));
      }
      kids.push(h('p', { text: adv.text }));
      var btns = [];
      var primary = adv.action === 'walk' ? function () { app.go('walk', { from: adv.stationId }); }
        : adv.action === 'progress' ? function () { app.go('progress'); } : toSetup;
      btns.push(D.btn(adv.label, { variant: 'primary', id: 'pal-rev-next-step', onClick: primary }));
      if (sum.answered) { btns.push(D.btn('Another round', { id: 'pal-rev-again', onClick: start })); }
      if (adv.action !== 'setup') { btns.push(D.btn('Change the review', { id: 'pal-rev-setup', onClick: toSetup })); }
      if (adv.action !== 'progress') { btns.push(D.btn('See your progress', { id: 'pal-rev-progress', onClick: function () { app.go('progress'); } })); }
      btns.push(D.btn('Back to the editor', { id: 'pal-rev-editor', onClick: function () { app.go('build'); } }));
      kids.push(h('div', { class: 'pal-row', style: { justifyContent: 'center' } }, btns));
      wrap.appendChild(h('div', { class: 'pal-result pal-card', role: 'status' }, kids));
      app.announce(sum.answered ? 'Review done. ' + sum.correct + ' of ' + sum.answered + ' right.' : 'Review ended.');
    }

    // ── keys ────────────────────────────────────────────────────────────────────────────────────
    function onKey(e) {
      if (W.dead || W.phase !== 'run' || e.altKey || e.metaKey) { return; }
      var t = e.target, tag = t && t.tagName ? String(t.tagName).toLowerCase() : '';
      var k = e.key;
      if (k === 'Escape') { stopReview(); if (e.preventDefault) { e.preventDefault(); } return; }
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select';
      if (typing) {
        if (k === 'Enter' && !W.checked && (tag === 'input' ? !e.shiftKey : e.ctrlKey)) { check(); if (e.preventDefault) { e.preventDefault(); } }
        return;
      }
      if (e.ctrlKey || !W.checked || !cur() || cur().type === 'free') { return; }
      var g = gradeOfKey(k);
      if (g) { grade(g); if (e.preventDefault) { e.preventDefault(); } return; }
      if (k === 'Enter' && tag !== 'button' && W.ev && W.ev.suggested) { grade(W.ev.suggested); if (e.preventDefault) { e.preventDefault(); } }
    }
    function destroy() {
      if (W.dead) { return; }
      if (W.phase === 'run' && W.results.length) { recordSession(); }
      W.dead = true;
      doc.removeEventListener('keydown', onKey);
      if (offChange) { offChange(); offChange = null; }
    }

    doc.addEventListener('keydown', onKey);
    offChange = app.onChange(function (ev) { if (!W.dead && W.phase === 'setup' && ev && ev.kind === 'palace' && ev.source !== 'review') { drawSetup(); } });
    drawSetup();
    if (opts.autostart && W.refs.start && !W.refs.start.disabled) { start(); }
    return {
      destroy: destroy, start: start, check: check, skip: skip, grade: grade,
      route: function () { return W.route || null; },
      state: function () {
        return { phase: W.phase, index: W.i, question: cur(), checked: W.checked, suggested: W.ev ? W.ev.suggested : null, answered: W.results.length, mode: W.mode, source: W.source };
      }
    };
  }

  var api = {
    render: render, GRADES: GRADES, COUNTS: COUNTS,
    plan: plan, evaluate: evaluate, verdictOf: verdictOf, gradeOfKey: gradeOfKey, summarize: summarize, adviceAfter: adviceAfter, withWords: withWords, durText: durText
  };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceReview = api;
}(typeof self !== 'undefined' ? self : this));
