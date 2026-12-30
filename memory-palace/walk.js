/*
 * 🏛 Memory palace — the guided walk (browser). Classic script (window.PalaceWalk), also module.exports for the pure parts.
 * Walks the route station by station: a study walk (see everything), a recall walk (the station first, your memory second) and an
 * eyes-closed walk (only numbers and names). Forwards, backwards or shuffled, the whole palace or a range of stations, with the
 * device's voice and / or on a timer, a marker every Nth station, a focus mode without the page chrome. A finished walk is counted
 * in the palace's stats; it never touches the review schedule. The steps come from SNEPalaceLearn.walkScript(); this file orders,
 * draws and speaks them. Text goes in with textContent only. Own code.
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, P = root.SNEPalace, L = root.SNEPalaceLearn;
  var h = D.h, clear = D.clear;
  var TICK = 250;                // ms between two ticks of the "stay here" bar
  var MIN_WALKED = 3;            // a walk that met fewer stations than this is not counted in the stats

  var DIRECTIONS = [
    { id: 'forward', icon: '➡', label: 'Forwards', blurb: 'In route order, the way you learned it.' },
    { id: 'backward', icon: '⬅', label: 'Backwards', blurb: 'From the last station back to the first. If you can do this, the route is really yours.' },
    { id: 'random', icon: '🔀', label: 'Shuffled', blurb: 'Stations in random order, so you cannot lean on the sequence.' }
  ];

  // ── pure helpers ────────────────────────────────────────────────────────────────────────────────
  function pick(list, id) { for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } } return list[0]; }
  function clamp(n, lo, hi) { n = +n; if (!isFinite(n)) { n = lo; } return Math.max(lo, Math.min(hi, Math.round(n))); }

  /** A station range clamped to the route: {from, to, total, count, whole}. Numbers are route numbers (1 = the first station); from > to are swapped. */
  function rangeOf(total, from, to) {
    total = Math.max(0, total | 0);
    if (!total) { return { from: 0, to: 0, total: 0, count: 0, whole: true }; }
    var a = clamp(from == null || from === '' ? 1 : from, 1, total), b = clamp(to == null || to === '' ? total : to, 1, total);
    if (a > b) { var t = a; a = b; b = t; }
    return { from: a, to: b, total: total, count: b - a + 1, whole: a === 1 && b === total };
  }
  /** What "Walk from here" means for a station number: forwards and shuffled go from there to the end, backwards from there to the start. */
  function anchorRange(total, number, direction) {
    total = Math.max(1, total | 0);
    var n = clamp(number, 1, total);
    return direction === 'backward' ? { from: 1, to: n } : { from: n, to: total };
  }
  function tipFor(walked) { var tips = L.WALK_TIPS; return walked % 3 === 0 && tips.length ? tips[(walked / 3 - 1) % tips.length] : ''; }
  function setLinger(script, sec) {
    script.steps.forEach(function (s) { if (s.type === 'station') { s.linger = script.mode === 'study' ? sec : Math.round(sec * 1.5); } });
    script.seconds = script.stations * sec;
  }
  /** The same steps with the stations in a random order: no room announcements, no route hints ("go through the door"), markers and tips counted again. */
  function shuffleScript(script, p, rng) {
    var intro = script.steps[0], end = script.steps[script.steps.length - 1];
    var stations = script.steps.filter(function (s) { return s.type === 'station'; });
    var every = p.settings.markEvery;
    var steps = [Object.assign({}, intro, { shuffled: true,
      say: 'Walk ' + p.title + ' in a random order. ' + stations.length + ' stations. Take a breath and begin.' })];
    L.shuffle(stations, rng).forEach(function (st, i) {
      var walked = i + 1;
      var cue = script.mode === 'blind' ? 'Station ' + st.number + ': ' + st.name + '.'
        : ['Station ' + st.number + ' of ' + st.total + ': ' + st.name + '.', st.description].filter(Boolean).join(' ');
      var next = Object.assign({}, st, { step: walked, lead: '', cue: cue, tip: tipFor(walked),
        marker: every > 0 && walked % every === 0 ? p.settings.markerImage : '' });
      next.say = script.mode === 'study' ? [cue, st.reveal].filter(Boolean).join(' ') : cue;
      steps.push(next);
    });
    steps.push(end);
    return Object.assign({}, script, { steps: steps });
  }
  /** The walk to take: SNEPalaceLearn.walkScript() in the chosen order. o: mode, direction (forward | backward | random), from, to, linger (seconds), rng. */
  function planWalk(p, o) {
    o = o || {};
    var total = P.route(p).length, r = rangeOf(total, o.from, o.to);
    var direction = pick(DIRECTIONS, o.direction).id;
    var script = L.walkScript(p, { mode: o.mode, reverse: direction === 'backward', from: r.from, to: r.to });
    if (direction === 'random') { script = shuffleScript(script, p, o.rng); }
    if (o.linger != null) { setLinger(script, clamp(o.linger, 5, 300)); }
    return { script: script, direction: direction, mode: script.mode, range: r, stations: script.stations };
  }
  /** Roughly how long a walk on its own timer takes, in seconds. */
  function estimateSeconds(stations, mode, linger) {
    var per = mode === 'study' ? linger : Math.round(linger * 1.5) + 3;
    return Math.round(stations * (per + 2));
  }
  /** How many stations in a range hold nothing yet. */
  function emptyIn(p, from, to) {
    var n = 0;
    P.route(p).forEach(function (r) { if (r.index >= from && r.index <= to && !r.station.items.length) { n++; } });
    return n;
  }
  /** What to do after a walk: study → a recall walk, recall or eyes-closed → the other way round, then a review. */
  function adviceAfter(mode, direction) {
    if (direction === 'backward' || direction === 'random') {
      return { action: 'review', label: 'Start a review', text: 'Walking against the grain shows whether the route is really yours. Now let the schedule take over: a short review brings each station back just before you would forget it.' };
    }
    if (mode === 'study') {
      return { action: 'recall', label: 'Walk it again as a recall walk', text: 'A second walk is where the memory sets. This time the station comes first and your memory second.' };
    }
    return { action: 'backward', label: 'Walk it backwards', text: 'Now walk it backwards. If you can do that, the route is really yours.' };
  }
  /** Did enough happen to count as a walk in the stats? */
  function countsAsWalk(met, total) { return met >= Math.min(MIN_WALKED, Math.max(1, total)); }
  /** How far along a step is, 0–100: the intro is 0, the end 100, a room counts as the first station behind it. */
  function percentAt(plan, i) {
    var steps = plan.script.steps, st = steps[i];
    if (!st || st.type === 'intro') { return 0; }
    if (st.type === 'end') { return 100; }
    if (st.type === 'zone') {
      for (var j = i + 1; j < steps.length; j++) { if (steps[j].type === 'station') { st = steps[j]; break; } }
    }
    var n = plan.script.stations || 1;
    return Math.round(Math.max(0, (st.step || 1) - 1) / n * 100);
  }
  function msgOf(e) { return e && e.message ? e.message : String(e || ''); }
  function minutesText(sec) { var m = Math.max(1, Math.round(sec / 60)); return m === 1 ? 'about a minute' : 'about ' + m + ' minutes'; }

  function durText(sec) {
    sec = Math.max(1, Math.round(sec));
    if (sec < 60) { return sec + ' seconds'; }
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + (m === 1 ? ' minute' : ' minutes') + (s >= 5 ? ' ' + s + ' seconds' : '');
  }
  function revealText(step) {
    if (step.reveal) { return step.reveal; }
    return step.items.length ? 'Here you placed: ' + step.items.map(function (i) { return i.text; }).join('. ') + '.' : 'Nothing is placed here yet.';
  }
  function card(title, kids) { return h('section', { class: 'pal-card' }, [h('h3', { class: 'pal-h', text: title })].concat(kids)); }

  // ── the view ────────────────────────────────────────────────────────────────────────────────────
  /**
   * render(host, app, opts) → {destroy, next, prev, reveal, start, state}.
   * opts: from (a station id: walk from there), mode (study | recall | blind), direction, reverse, random, linger (seconds), autostart.
   */
  function render(host, app, opts) {
    opts = opts || {};
    var doc = root.document;
    var p0 = app.palace();
    var s0 = p0 && p0.settings ? p0.settings : {};
    var total0 = p0 ? P.route(p0).length : 0;
    var W = {
      phase: 'setup', dead: false, palaceId: p0 ? p0.id : '',
      mode: pick(L.WALK_MODES, opts.mode || app.pref('walkMode', 'study')).id,
      direction: opts.random ? 'random' : (opts.reverse ? 'backward' : pick(DIRECTIONS, opts.direction || app.pref('walkDirection', 'forward')).id),
      from: 1, to: total0, anchor: 0, touched: false,
      voice: s0.voice === true, auto: s0.autoAdvance === true,
      linger: opts.linger ? clamp(opts.linger, 5, 300) : clamp(s0.lingerSec || 20, 5, 300), rate: s0.rate || 1,
      plan: null, i: 0, revealed: false, paused: false, visited: {}, startMs: 0, endMs: 0, recorded: false, focus: false,
      voiceCtl: null, voiceNote: '', timer: null, token: 0, refs: {}
    };
    if (opts.from && p0) {
      var n0 = P.numberOf(p0, opts.from);
      if (n0) { var ar = anchorRange(total0, n0, W.direction); W.anchor = n0; W.from = ar.from; W.to = ar.to; }
    }
    var wrap = h('div', { class: 'pal-walk' });
    host.appendChild(wrap);
    var offChange = null;

    function cur() { return W.plan ? W.plan.script.steps[W.i] : null; }
    function setFocus(on) {
      W.focus = !!on;
      if (doc.body && doc.body.classList) { if (W.focus) { doc.body.classList.add('pal-focus'); } else { doc.body.classList.remove('pal-focus'); } }
    }

    // ── voice and timers ────────────────────────────────────────────────────────────────────────
    function voiceReady() { return !!(root.SNETTS && typeof root.SNETTS.speak === 'function'); }
    function stopVoice() { if (W.voiceCtl) { try { W.voiceCtl.stop(); } catch (e) { /* already stopped */ } W.voiceCtl = null; } }
    /** Cancel the running wait and every pending callback; the voice keeps talking. */
    function cancelTimer() { if (W.timer) { clearTimeout(W.timer); W.timer = null; } W.token++; }
    function halt() { cancelTimer(); stopVoice(); }
    function voiceFailed(e) {
      W.voice = false;
      W.voiceNote = msgOf(e) + ' The voice is off for this walk.';
      paintNote();
      syncBar();
    }
    /** Speak text, then call done (at once when nothing is spoken). A newer step or a pause cancels the callback. */
    function say(text, done) {
      stopVoice();
      if (!text || !W.voice) { done(); return; }
      if (!voiceReady()) { voiceFailed(new Error('Reading aloud is not available on this page.')); done(); return; }
      var my = W.token, p = app.palace();
      try {
        W.voiceCtl = root.SNETTS.speak({
          text: text, lang: p && p.settings ? p.settings.voiceLang : 'en', rate: W.rate,
          onEnd: function () { if (my !== W.token || W.dead) { return; } W.voiceCtl = null; done(); },
          onError: function (e) { if (my !== W.token || W.dead) { return; } W.voiceCtl = null; voiceFailed(e); done(); }
        });
      } catch (e2) { voiceFailed(e2); done(); }
    }
    /** Wait sec seconds (the bar fills in 250 ms ticks), then fn. Used only while the walk moves on by itself. */
    function wait(sec, fn) {
      var my = W.token, total = Math.max(0.5, sec) * 1000, spent = 0;
      paintLinger(0);
      (function tick() {
        W.timer = setTimeout(function () {
          W.timer = null;
          if (my !== W.token || W.dead) { return; }
          spent += TICK;
          paintLinger(Math.min(1, spent / total));
          if (spent >= total) { fn(); } else { tick(); }
        }, TICK);
      }());
    }

    // ── the walk itself ─────────────────────────────────────────────────────────────────────────
    /** What happens at a step on its own: speak it, then (when it moves on by itself) wait and go on, or reveal and go on. */
    function runFlow(step) {
      var my = W.token;
      var text = step.type === 'station' && W.mode !== 'study' && W.revealed && step.items.length ? step.reveal : step.say;
      say(text, function () { if (my === W.token && !W.dead) { afterCue(step); } });
    }
    function afterCue(step) {
      if (!W.auto || W.paused) { return; }
      if (step.type === 'intro') { wait(4, next); }
      else if (step.type === 'zone') { wait(2, next); }
      else if (step.type === 'station') {
        if (W.mode === 'study' || W.revealed) { wait(W.mode === 'study' || !step.items.length ? step.linger : 3, next); }
        else { wait(step.linger, function () { doReveal(step); }); }
      }
    }
    function doReveal(step) {
      if (W.revealed || !step || step.type !== 'station') { return; }
      halt();
      W.revealed = true;
      paintStep();
      if (!W.voice) { app.announce(revealText(step)); }
      var my = W.token;
      say(step.reveal, function () { if (my === W.token && !W.dead && W.auto && !W.paused) { wait(3, next); } });
    }
    function enterStep(i) {
      halt();
      var steps = W.plan.script.steps;
      W.i = Math.max(0, Math.min(steps.length - 1, i));
      var step = steps[W.i];
      if (step.type === 'end') { finishWalk(); return; }
      W.revealed = W.mode === 'study' || step.type !== 'station' || !step.items.length;
      if (step.type === 'station') { W.visited[step.id] = true; }
      paintStep();
      syncBar();
      if (!W.voice) { app.announce(step.type === 'station' ? (W.revealed ? step.say : step.cue) : step.say); }
      if (!W.paused) { runFlow(step); }
    }
    function next() {
      if (W.phase !== 'walk') { return; }
      if (W.i >= W.plan.script.steps.length - 1) { finishWalk(); return; }
      enterStep(W.i + 1);
    }
    function prev() { if (W.phase === 'walk' && W.i > 0) { enterStep(W.i - 1); } }
    function reveal() { if (W.phase === 'walk') { doReveal(cur()); } }
    /** Space and Enter: reveal what is hidden, otherwise move on. */
    function primary() {
      var step = cur();
      if (step && step.type === 'station' && !W.revealed) { doReveal(step); } else { next(); }
    }
    function pause() {
      if (W.phase !== 'walk' || W.paused) { return; }
      W.paused = true; halt(); paintStep(); syncBar();
    }
    function resume() {
      if (W.phase !== 'walk' || !W.paused) { return; }
      W.paused = false; paintStep(); syncBar();
      var step = cur();
      if (step && step.type !== 'end') { runFlow(step); }
    }
    function togglePause() { if (W.paused) { resume(); } else { pause(); } }
    /** ✨ on a station: the AI explains it; the walk waits (and keys are ignored) while the note is open. */
    function explain(step) {
      if (!step || W.explaining || !root.PalaceAI || !root.PalaceAI.openExplain) { return; }
      var held = !W.paused && (W.auto || W.voice);
      W.explaining = true;
      if (held) { pause(); }
      root.PalaceAI.openExplain(app, { stationId: step.id, onClose: function () { W.explaining = false; if (held && !W.dead) { resume(); } } });
    }
    function toggleVoice() {
      W.voice = !W.voice;
      if (!W.voice) { stopVoice(); } else if (!voiceReady()) { voiceFailed(new Error('Reading aloud is not available on this page.')); return; }
      W.voiceNote = '';
      paintNote(); syncBar();
      var step = cur();
      if (W.voice && W.phase === 'walk' && !W.paused && step && step.type !== 'end') { halt(); runFlow(step); }
    }
    function toggleAuto() {
      W.auto = !W.auto;
      var step = cur();
      if (!W.auto) { cancelTimer(); paintStep(); }
      else if (W.phase === 'walk' && !W.paused && step && step.type !== 'end') { halt(); paintStep(); runFlow(step); }
      syncBar();
    }
    function setRate(v) {
      W.rate = Math.max(0.5, Math.min(2, +v || 1));
      if (W.voiceCtl && W.voiceCtl.setRate) { try { W.voiceCtl.setRate(W.rate); } catch (e) { /* the voice keeps its speed */ } }
    }
    function toggleFocus() { setFocus(!W.focus); syncBar(); }
    function recordWalk() {
      if (W.recorded || !W.plan) { return; }
      if (!countsAsWalk(Object.keys(W.visited).length, W.plan.stations)) { return; }
      var p = app.palace();
      if (!p || p.id !== W.palaceId) { return; }
      W.recorded = true;
      app.update(L.recordSession(p, app.now(), { walk: true }), { progress: true, source: 'walk', label: 'Walk' });
    }
    function finishWalk() {
      halt();
      W.phase = 'end'; W.endMs = app.now();
      recordWalk();
      drawEnd(false);
      var steps = W.plan.script.steps;
      if (W.voice) { say(steps[steps.length - 1].say, function () { /* nothing follows */ }); } else { app.announce('You reached the end of the walk.'); }
    }
    function stopWalk() {
      halt();
      if (!Object.keys(W.visited).length) { toSetup(); return; }
      W.phase = 'end'; W.endMs = app.now();
      recordWalk();
      drawEnd(true);
    }
    function toSetup() { halt(); W.plan = null; W.refs = {}; drawSetup(); }
    function startWalk() {
      var p = app.palace();
      if (!p) { return; }
      var plan = planWalk(p, { mode: W.mode, direction: W.direction, from: W.from, to: W.to, linger: W.linger });
      if (!plan.stations) { app.toast('There are no stations in that range.', 'warning'); return; }
      app.setPref({ walkMode: W.mode, walkDirection: W.direction });
      halt();
      W.plan = plan; W.visited = {}; W.recorded = false; W.paused = false; W.voiceNote = '';
      W.startMs = app.now(); W.endMs = 0; W.palaceId = p.id; W.phase = 'walk';
      drawWalk();
      enterStep(0);
    }
    function bringBack() {
      var p = app.palace();
      if (!p) { return; }
      if (root.PalaceLibrary && root.PalaceLibrary.setRetired) { root.PalaceLibrary.setRetired(app, p.id, false); return; }
      app.update(P.unretire(p), { label: 'Bring the palace back', structural: true });
    }
    /** The same walk as a video: the Share view holds the card; what was chosen here (kind, direction, stations) goes with it. */
    function makeVideo() {
      var VU = root.PalaceVideoUI;
      if (!VU || typeof VU.fromWalk !== 'function') { return; }
      var rg = rangeOf(P.route(app.palace()).length, W.from, W.to);
      VU.fromWalk(app, { mode: W.mode, reverse: W.direction === 'backward', from: rg.from, to: rg.to });
    }

    // ── the setup screen ────────────────────────────────────────────────────────────────────────
    function drawSetup() {
      var p = app.palace();
      W.phase = 'setup'; W.refs = {};
      setFocus(false);
      clear(wrap); wrap.className = 'pal-walk pal-walk-setup'; wrap.setAttribute('data-phase', 'setup');
      if (!p) { return; }
      var rt = P.route(p), total = rt.length;
      if (!total) {
        wrap.appendChild(h('div', { class: 'pal-empty' }, [
          h('h2', { class: 'pal-h', text: 'There is nothing to walk yet' }),
          h('p', { text: 'A walk goes from station to station. Add a room and a few stations in the editor first.' }),
          D.btn('Open the editor', { variant: 'primary', id: 'pal-walk-editor', onClick: function () { app.go('build'); } })
        ]));
        return;
      }
      var rg = rangeOf(total, W.from, W.to);
      W.from = rg.from; W.to = rg.to;
      var R = W.refs;

      wrap.appendChild(h('h2', { class: 'pal-h', text: 'Guided walk' }));
      wrap.appendChild(h('p', { class: 'pal-muted', text: 'Walk ' + p.title + ' in one fixed order and meet each picture where you put it. Walking is how a palace is learned; reviews keep it learned.' }));
      if (p.status === 'retired') {
        wrap.appendChild(h('div', { class: 'pal-callout', role: 'status' }, [h('b', { text: '💤 Retired. ' }), 'This palace no longer asks for reviews. You can still walk it. ',
          D.btn('Bring it back', { size: 'sm', id: 'pal-walk-unretire', onClick: bringBack })]));
      }

      // the kind of walk
      var modes = h('div', { class: 'pal-modes', role: 'group', 'aria-label': 'Kind of walk' });
      R.modes = {};
      L.WALK_MODES.forEach(function (m) {
        var b = h('button', { type: 'button', class: 'pal-mode', 'data-mode': m.id, 'aria-pressed': String(W.mode === m.id) }, [h('b', { text: m.icon + ' ' + m.label }), h('span', { text: m.blurb })]);
        b.addEventListener('click', function () { W.mode = m.id; paintSetup(); });
        R.modes[m.id] = b;
        modes.appendChild(b);
      });
      var dirs = h('div', { class: 'pal-row', role: 'group', 'aria-label': 'Direction' });
      R.dirs = {};
      DIRECTIONS.forEach(function (d) {
        var b = D.btn(d.icon + ' ' + d.label, { pressed: W.direction === d.id, onClick: function () { setDirection(d.id); } });
        b.setAttribute('data-direction', d.id);
        R.dirs[d.id] = b;
        dirs.appendChild(b);
      });
      R.dirBlurb = h('p', { class: 'pal-hint pal-muted' });
      wrap.appendChild(card('How do you want to walk?', [modes, h('div', { class: 'pal-field' }, [h('span', { class: 'pal-lab', text: 'Direction' }), dirs, R.dirBlurb])]));

      // which stations
      var zr = [];
      p.zones.forEach(function (z) {
        var idx = rt.filter(function (r) { return r.zone.id === z.id; }).map(function (r) { return r.index; });
        if (idx.length) { zr.push({ id: z.id, name: z.name, from: idx[0], to: idx[idx.length - 1] }); }
      });
      R.room = h('select', { class: 'sne-input', id: 'pal-walk-room', 'aria-label': 'Walk one room or the whole palace' },
        [h('option', { value: '', text: 'The whole palace (' + D.plural(total, 'station') + ')' })].concat(zr.map(function (z) {
          return h('option', { value: z.id, text: z.name + ' (stations ' + z.from + (z.to > z.from ? '–' + z.to : '') + ')' });
        })));
      R.from = h('input', { type: 'number', class: 'sne-input', id: 'pal-walk-from', min: '1', max: String(total), step: '1', value: String(W.from), 'aria-label': 'First station' });
      R.to = h('input', { type: 'number', class: 'sne-input', id: 'pal-walk-to', min: '1', max: String(total), step: '1', value: String(W.to), 'aria-label': 'Last station' });
      R.room.addEventListener('change', function () {
        var z = zr.filter(function (x) { return x.id === R.room.value; })[0];
        W.touched = true;
        W.from = z ? z.from : 1; W.to = z ? z.to : total;
        syncRange(total);
        paintSetup();
      });
      R.from.addEventListener('input', function () { W.from = R.from.value; W.touched = true; paintSetup(); });
      R.to.addEventListener('input', function () { W.to = R.to.value; W.touched = true; paintSetup(); });
      R.from.addEventListener('change', function () { W.from = R.from.value; W.touched = true; syncRange(total); paintSetup(); });
      R.to.addEventListener('change', function () { W.to = R.to.value; W.touched = true; syncRange(total); paintSetup(); });
      wrap.appendChild(card('Which stations?', [
        h('div', { class: 'pal-field' }, [h('label', { for: 'pal-walk-room', text: 'Room' }), R.room]),
        h('div', { class: 'pal-row' }, [
          h('div', { class: 'pal-field' }, [h('label', { for: 'pal-walk-from', text: 'From station' }), R.from]),
          h('div', { class: 'pal-field' }, [h('label', { for: 'pal-walk-to', text: 'To station' }), R.to])
        ]),
        W.anchor ? h('p', { class: 'pal-hint pal-muted', text: 'Station ' + W.anchor + ' is where you asked to start.' }) : null
      ]));

      // hands-free
      R.voice = h('input', { type: 'checkbox', id: 'pal-walk-voice', checked: W.voice });
      R.auto = h('input', { type: 'checkbox', id: 'pal-walk-auto', checked: W.auto });
      R.linger = h('input', { type: 'number', class: 'sne-input', id: 'pal-walk-linger', min: '5', max: '300', step: '5', value: String(W.linger), 'aria-label': 'Seconds at each station' });
      R.voiceHint = h('span', { class: 'pal-hint' });
      R.voice.addEventListener('change', function () { W.voice = R.voice.checked; paintSetup(); });
      R.auto.addEventListener('change', function () { W.auto = R.auto.checked; paintSetup(); });
      R.linger.addEventListener('input', function () { W.linger = clamp(R.linger.value, 5, 300); paintSetup(); });
      R.linger.addEventListener('change', function () { W.linger = clamp(R.linger.value, 5, 300); R.linger.value = String(W.linger); paintSetup(); });
      wrap.appendChild(card('Hands-free', [
        h('div', { class: 'pal-field' }, [h('label', { class: 'pal-row' }, [R.voice, h('span', { text: 'Speak aloud' })]), R.voiceHint]),
        h('div', { class: 'pal-field' }, [h('label', { class: 'pal-row' }, [R.auto, h('span', { text: 'Move on by itself' })]),
          h('span', { class: 'pal-hint', text: 'Without this you step with the arrow keys (or the buttons). Space reveals, then moves on.' })]),
        h('div', { class: 'pal-field' }, [h('label', { for: 'pal-walk-linger', text: 'Seconds at each station' }), R.linger,
          h('span', { class: 'pal-hint', text: 'Used when it moves on by itself. A study walk stays this long; a recall walk thinks for one and a half times as long first.' })])
      ]));

      // start
      R.summary = h('p', { class: 'pal-lab', role: 'status', 'aria-live': 'polite' });
      R.warn = h('div', { class: 'pal-callout', role: 'status', hidden: true });
      R.start = D.btn('▶ Start the walk', { variant: 'primary', id: 'pal-walk-start', onClick: startWalk });
      R.video = root.PalaceVideoUI && typeof root.PalaceVideoUI.fromWalk === 'function'
        ? D.btn('🎬 Make a video of this walk', { id: 'pal-walk-video', title: 'A character walks the same route and the walk is read out. You play it in the Whiteboard.', onClick: makeVideo }) : null;
      wrap.appendChild(h('div', { class: 'pal-card' }, [R.summary, R.warn, h('div', { class: 'pal-row' }, [R.start, R.video,
        D.btn('Review instead', { id: 'pal-walk-review-instead', onClick: function () { app.go('review'); } }),
        D.btn('Back to the editor', { id: 'pal-walk-editor', onClick: function () { app.go('build'); } })])]));

      wrap.appendChild(card('Before you start', [h('ul', { class: 'pal-muted' }, [
        'Start at the same door every time and keep the same direction: a fixed route is what makes the places work.',
        'Walk slowly. Spend a few seconds just seeing the place before the picture arrives.',
        'Make each picture big, odd and moving, and add a sound, a smell or a feeling.',
        'Say what you see out loud once. Speaking adds a second route to the memory.',
        'After a study walk, try a recall walk, then a backwards walk, then let the reviews take over.'
      ].map(function (t) { return h('li', { text: t }); }))]));
      paintSetup();
    }
    function setDirection(id) {
      W.direction = id;
      var p = app.palace();
      if (W.anchor && !W.touched && p) {
        var total = P.route(p).length, ar = anchorRange(total, W.anchor, id);
        W.from = ar.from; W.to = ar.to;
        syncRange(total);
      }
      paintSetup();
    }
    /** Put the clamped range back into the number boxes and the room list. */
    function syncRange(total) {
      var R = W.refs, rg = rangeOf(total, W.from, W.to);
      W.from = rg.from; W.to = rg.to;
      if (R.from) { R.from.value = String(rg.from); }
      if (R.to) { R.to.value = String(rg.to); }
    }
    function paintSetup() {
      var R = W.refs, p = app.palace();
      if (!R.summary || !p) { return; }
      var total = P.route(p).length, rg = rangeOf(total, W.from, W.to);
      Object.keys(R.modes).forEach(function (id) { R.modes[id].setAttribute('aria-pressed', String(W.mode === id)); });
      Object.keys(R.dirs).forEach(function (id) { R.dirs[id].setAttribute('aria-pressed', String(W.direction === id)); });
      R.dirBlurb.textContent = pick(DIRECTIONS, W.direction).blurb;
      var parts = [D.plural(rg.count, 'station') + (rg.whole ? ' (the whole route)' : ' of ' + total)];
      if (W.auto) { parts.push(minutesText(estimateSeconds(rg.count, W.mode, W.linger)) + ' on its own timer'); }
      R.summary.textContent = pick(L.WALK_MODES, W.mode).label + ', ' + pick(DIRECTIONS, W.direction).label.toLowerCase() + ': ' + parts.join(', ') + '.';
      var empty = emptyIn(p, rg.from, rg.to), warn = '';
      if (empty && empty === rg.count) { warn = 'None of these stations holds anything yet, so a walk would only show their names. Add what you want to remember in the editor first.'; }
      else if (empty) { warn = empty === 1 ? '1 station in this range holds nothing yet. It is walked too, but it teaches nothing.' : empty + ' stations in this range hold nothing yet. They are walked too, but they teach nothing.'; }
      R.warn.textContent = warn; R.warn.hidden = !warn;
      R.start.disabled = rg.count === 0;
      if (R.video) { R.video.disabled = rg.count === 0; }
      var hint = '';
      if (W.voice && !voiceReady()) { hint = 'Reading aloud is not available on this page.'; }
      else if (W.voice) { hint = 'Uses the voice chosen in Settings → Read aloud. A voice that sends text out of this device speaks only after you allow it there.'; }
      R.voiceHint.textContent = hint;
    }

    // ── the walk screen ─────────────────────────────────────────────────────────────────────────
    function drawWalk() {
      clear(wrap); wrap.className = 'pal-walk'; wrap.setAttribute('data-phase', 'walk');
      var R = W.refs = {};
      R.progress = h('div', { class: 'pal-progress', role: 'progressbar', 'aria-label': 'Progress through the walk', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, [h('i')]);
      R.stage = h('div', { class: 'pal-stage-host' });
      R.note = h('p', { class: 'pal-hint pal-muted', role: 'status', hidden: true });
      R.prev = D.btn('⏮ Back', { id: 'pal-walk-prev', title: 'Previous station (←)', onClick: prev });
      R.pause = D.btn('⏸ Pause', { id: 'pal-walk-pause', title: 'Pause the voice and the timer (P)', onClick: togglePause });
      R.next = D.btn('Next ⏭', { id: 'pal-walk-next', variant: 'primary', title: 'Next station (→ or Space)', onClick: next });
      R.voice = D.btn('🔊 Voice on', { id: 'pal-walk-voice-btn', title: 'Read each station aloud (V)', onClick: toggleVoice });
      R.auto = D.btn('⏱ Moves on by itself', { id: 'pal-walk-auto-btn', title: 'Move on by itself after a few seconds', onClick: toggleAuto });
      R.rate = h('input', { type: 'range', id: 'pal-walk-rate', min: '0.5', max: '2', step: '0.1', value: String(W.rate), 'aria-label': 'Speaking speed' });
      R.rate.addEventListener('input', function () { setRate(R.rate.value); });
      R.focus = D.btn('⛶ Focus', { id: 'pal-walk-focus', title: 'Hide the page chrome (F)', onClick: toggleFocus });
      R.stop = D.btn('■ End', { id: 'pal-walk-stop', title: 'End the walk (Esc)', onClick: stopWalk });
      R.bar = h('div', { class: 'pal-walkbar', role: 'toolbar', 'aria-label': 'Walk controls' }, [
        R.prev, R.pause, R.next,
        h('div', { class: 'pal-grow' }, [R.voice, h('label', { class: 'pal-small pal-muted', 'for': 'pal-walk-rate', text: 'Speed' }), R.rate, R.auto]),
        R.focus, R.stop
      ]);
      wrap.appendChild(R.progress); wrap.appendChild(R.stage); wrap.appendChild(R.note); wrap.appendChild(R.bar);
      wrap.appendChild(h('p', { class: 'pal-small pal-muted', text: 'Keys: ← → step, Space reveals then moves on, P pause, V voice, F focus, Esc ends the walk.' }));
      paintNote();
      syncBar();
    }
    function paintNote() { var n = W.refs.note; if (n) { n.textContent = W.voiceNote; n.hidden = !W.voiceNote; } }
    function paintLinger(f) { var l = W.refs.linger; if (l && l.firstChild) { l.firstChild.style.setProperty('--f', String(f)); } }
    function paintProgress() {
      var R = W.refs;
      if (!R.progress || !W.plan) { return; }
      var pct = percentAt(W.plan, W.i);
      R.progress.firstChild.style.setProperty('--v', String(pct));
      R.progress.setAttribute('aria-valuenow', String(pct));
    }
    function syncBar() {
      var R = W.refs;
      if (!R.prev || !W.plan) { return; }
      var steps = W.plan.script.steps;
      R.prev.disabled = W.i === 0;
      R.next.textContent = W.i >= steps.length - 2 ? 'Finish ⏭' : 'Next ⏭';
      R.pause.hidden = !(W.auto || W.voice);
      R.pause.textContent = W.paused ? '▶ Resume' : '⏸ Pause';
      R.voice.setAttribute('aria-pressed', String(W.voice));
      R.voice.textContent = W.voice ? '🔊 Voice on' : '🔇 Voice off';
      R.auto.setAttribute('aria-pressed', String(W.auto));
      R.focus.setAttribute('aria-pressed', String(W.focus));
    }
    function paintStep() {
      var R = W.refs, step = cur();
      if (!R.stage || !step) { return; }
      R.linger = null;
      clear(R.stage);
      var node = stageNode(step);
      if (W.paused) { node.insertBefore(h('span', { class: 'pal-chip', 'data-kind': 'info', text: '⏸ Paused' }), node.firstChild); }
      R.stage.appendChild(node);
      paintProgress();
    }
    function itemNode(it) {
      var A = root.PalaceArtUI;
      return h('div', { class: 'pal-stage-item' }, [it.art && A ? A.tile(it.art, { size: 56 }) : null, h('b', { text: it.text }), it.detail ? h('span', { text: it.detail }) : null, it.image ? h('em', { text: '🖼 ' + it.image }) : null]);
    }
    /** One step of the walk as a card: the intro, a room, a station (what shows depends on the kind of walk) . */
    function stageNode(step) {
      var plan = W.plan, mode = W.mode, kids = [];
      if (step.type === 'intro') {
        kids.push(h('span', { class: 'pal-zone-tag', text: pick(L.WALK_MODES, mode).label + ' · ' + pick(DIRECTIONS, plan.direction).label.toLowerCase() }));
        kids.push(h('h2', { text: step.title }));
        kids.push(h('p', { text: D.plural(step.stations, 'station') + ' · ' + D.plural(step.items, 'item') + ' to remember' }));
        kids.push(h('p', { text: step.shuffled ? 'The stations come in a random order, so you cannot lean on the route. Take a breath and begin.'
          : 'Take a breath. Picture the start of your route and walk in slowly: see the place first, then let the picture arrive.' }));
        kids.push(h('div', { class: 'pal-row' }, [D.btn('Begin', { variant: 'primary', id: 'pal-walk-begin', onClick: next })]));
        return h('div', { class: 'pal-stage pal-c-pink', 'data-kind': 'intro' }, kids);
      }
      if (step.type === 'zone') {
        kids.push(h('span', { class: 'pal-zone-tag', text: plan.script.reverse ? 'Back through' : 'Entering' }));
        kids.push(h('h2', { text: step.name }));
        if (step.notes) { kids.push(h('p', { text: step.notes })); }
        kids.push(h('p', { class: 'pal-muted', text: D.plural(step.stations, 'station') + ' in this room.' }));
        return h('div', { class: 'pal-stage pal-c-' + (step.color || 'pink'), 'data-kind': 'zone' }, kids);
      }
      // a station
      var shown = mode === 'study' || W.revealed;
      kids.push(h('div', { class: 'pal-stage-top' }, [
        h('span', { class: 'pal-stage-num', text: String(step.number) }),
        h('span', { class: 'pal-stage-of', text: 'of ' + step.total }),
        h('span', { class: 'pal-zone-tag', text: step.zone }),
        shown && root.PalaceAI && root.PalaceAI.openExplain
          ? D.btn('✨', { size: 'sm', id: 'pal-walk-explain', title: 'Explain this station with AI to help you remember it', 'aria-label': 'Explain this station with AI', onClick: function () { explain(step); } })
          : null
      ]));
      kids.push(h('h2', { text: step.name }));
      if (mode !== 'blind' || shown) {
        if (step.description) { kids.push(h('p', { text: step.description })); }
        if (step.lead) { kids.push(h('p', { class: 'pal-lead', text: step.lead })); }
        if (step.photo) { kids.push(h('img', { class: 'pal-photo', src: step.photo, alt: 'Your photo of ' + step.name })); }
        if (step.marker) { kids.push(h('div', { class: 'pal-marker', role: 'note' }, [h('b', { text: '⭐ Marker station' }), h('span', { text: 'Look for: ' + step.marker })])); }
      }
      if (shown) {
        if (step.items.length) { kids.push(h('div', { class: 'pal-stage-items' }, step.items.map(itemNode))); }
        else { kids.push(h('p', { class: 'pal-muted', text: 'Nothing is stored here yet. Add something in the editor, or let this station be a pause.' })); }
      } else {
        kids.push(h('div', { class: 'pal-hidden-reveal', role: 'group' }, [
          h('p', { text: mode === 'blind' ? 'Eyes closed. See ' + step.name + ' in your mind and what happens there. Press Space to peek.'
            : 'Say what you placed here, out loud or in your head.' + (step.items.length ? ' (' + D.plural(step.items.length, 'item') + ' here.)' : '') }),
          D.btn(mode === 'blind' ? 'Peek' : 'Reveal', { variant: 'primary', id: 'pal-walk-reveal', onClick: reveal })
        ]));
      }
      if (step.tip && mode !== 'blind') { kids.push(h('div', { class: 'pal-tip', role: 'note', text: '💡 ' + step.tip })); }
      if (W.auto && !W.paused) { W.refs.linger = h('div', { class: 'pal-linger', 'aria-hidden': 'true' }, [h('i')]); kids.push(W.refs.linger); }
      return h('div', { class: 'pal-stage pal-c-' + (step.zoneColor || 'pink'), 'data-kind': 'station', 'data-mode': mode, 'data-revealed': String(shown) }, kids);
    }

    // ── the end screen ──────────────────────────────────────────────────────────────────────────
    function drawEnd(early) {
      clear(wrap); wrap.className = 'pal-walk'; wrap.setAttribute('data-phase', 'end');
      setFocus(false);
      var plan = W.plan, p = app.palace(), met = Object.keys(W.visited).length;
      var secs = Math.max(1, Math.round((W.endMs - W.startMs) / 1000));
      var adv = adviceAfter(W.mode, plan.direction), counted = countsAsWalk(met, plan.stations);
      var again = function (over) { return function () { Object.keys(over).forEach(function (k) { W[k] = over[k]; }); startWalk(); }; };
      var buttons = [];
      if (adv.action === 'review' && p && p.status === 'retired') {
        adv = { action: 'again', label: 'Walk it again', text: 'This palace is retired, so it asks for no reviews. Walk it whenever you like.' };
      }
      if (adv.action === 'recall') { buttons.push(D.btn(adv.label, { variant: 'primary', id: 'pal-walk-next-step', onClick: again({ mode: 'recall', direction: 'forward' }) })); }
      else if (adv.action === 'backward') { buttons.push(D.btn(adv.label, { variant: 'primary', id: 'pal-walk-next-step', onClick: again({ direction: 'backward' }) })); }
      else if (adv.action === 'review') { buttons.push(D.btn(adv.label, { variant: 'primary', id: 'pal-walk-next-step', onClick: function () { app.go('review'); } })); }
      else { buttons.push(D.btn(adv.label, { variant: 'primary', id: 'pal-walk-next-step', onClick: again({}) })); }
      if (adv.action !== 'again') { buttons.push(D.btn('Walk it again', { id: 'pal-walk-again', onClick: again({}) })); }
      if (adv.action !== 'review' && p && p.status !== 'retired') { buttons.push(D.btn('Start a review', { id: 'pal-walk-review', onClick: function () { app.go('review'); } })); }
      buttons.push(D.btn('Change the walk', { id: 'pal-walk-setup', onClick: toSetup }));
      buttons.push(D.btn('Back to the editor', { id: 'pal-walk-editor', onClick: function () { app.go('build'); } }));
      wrap.appendChild(h('div', { class: 'pal-stage pal-end pal-c-green', 'data-kind': 'end', role: 'status' }, [
        h('h2', { text: early ? 'Walk ended' : 'You reached the end' }),
        h('p', { text: 'You met ' + D.plural(met, 'station') + (met !== plan.stations ? ' of ' + plan.stations : '') + ' in ' + durText(secs) + '. '
          + (counted ? 'This walk is counted in your progress.' : 'Walks of fewer than ' + MIN_WALKED + ' stations are not counted.') }),
        h('p', { text: adv.text }),
        h('div', { class: 'pal-row', style: { justifyContent: 'center' } }, buttons)
      ]));
    }

    // ── keys, visibility, start ─────────────────────────────────────────────────────────────────
    function onKey(e) {
      if (W.dead || W.phase !== 'walk' || W.explaining || e.ctrlKey || e.metaKey || e.altKey) { return; }
      var t = e.target, tag = t && t.tagName ? String(t.tagName).toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) { return; }
      var k = e.key;
      if ((k === ' ' || k === 'Spacebar' || k === 'Enter') && tag === 'button') { return; }
      var handled = true;
      if (k === 'ArrowRight' || k === 'PageDown') { next(); }
      else if (k === 'ArrowLeft' || k === 'PageUp') { prev(); }
      else if (k === ' ' || k === 'Spacebar' || k === 'Enter') { primary(); }
      else if (k === 'r' || k === 'R') { reveal(); }
      else if (k === 'p' || k === 'P') { togglePause(); }
      else if (k === 'v' || k === 'V') { toggleVoice(); }
      else if (k === 'f' || k === 'F') { toggleFocus(); }
      else if (k === 'Escape') { if (W.focus) { toggleFocus(); } else { stopWalk(); } }
      else { handled = false; }
      if (handled && e.preventDefault) { e.preventDefault(); }
    }
    function onVis() { if (doc.hidden && W.phase === 'walk' && (W.auto || W.voice)) { pause(); } }
    function destroy() {
      if (W.dead) { return; }
      var inWalk = W.phase === 'walk';
      halt();
      if (inWalk) { recordWalk(); }
      W.dead = true;
      doc.removeEventListener('keydown', onKey);
      doc.removeEventListener('visibilitychange', onVis);
      if (offChange) { offChange(); offChange = null; }
      setFocus(false);
    }

    doc.addEventListener('keydown', onKey);
    doc.addEventListener('visibilitychange', onVis);
    offChange = app.onChange(function (ev) { if (!W.dead && W.phase === 'setup' && ev && ev.kind === 'palace' && ev.source !== 'walk') { drawSetup(); } });
    drawSetup();
    if ((opts.autostart || opts.from) && total0 && W.phase === 'setup') { startWalk(); }
    return {
      destroy: destroy, next: next, prev: prev, reveal: reveal, start: startWalk, pause: pause, resume: resume,
      state: function () {
        return { phase: W.phase, index: W.i, step: cur(), mode: W.mode, direction: W.direction, revealed: W.revealed, paused: W.paused, auto: W.auto,
          voice: W.voice, met: Object.keys(W.visited).length, recorded: W.recorded };
      }
    };
  }

  var api = {
    render: render, DIRECTIONS: DIRECTIONS, TICK: TICK, MIN_WALKED: MIN_WALKED,
    rangeOf: rangeOf, anchorRange: anchorRange, planWalk: planWalk, shuffleScript: shuffleScript, estimateSeconds: estimateSeconds, emptyIn: emptyIn,
    adviceAfter: adviceAfter, countsAsWalk: countsAsWalk, percentAt: percentAt, minutesText: minutesText, durText: durText, revealText: revealText
  };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceWalk = api;
}(typeof self !== 'undefined' ? self : this));
