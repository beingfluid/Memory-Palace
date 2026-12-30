/**
 * 🏛 Memory palace → video, the card of the Share view and the hand-over from the walk setup (PalaceVideoUI).
 *
 * A character walks from place to place and the walk is read out, with the pictures of your items: a study walk, a recall walk
 * (the place first, the items after a pause) or an eyes-closed walk, forwards or backwards. The video is a whiteboard project: play it
 * in the Whiteboard (voice, captions, MP4 / WebM export) or save the file. The work is done by SNEPalaceVideo (pure). This file loads
 * the whiteboard's drawing library the first time the card opens, draws the card and wires the buttons.
 * Text goes in with textContent only. Nothing is uploaded.
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, P = root.SNEPalace, L = root.SNEPalaceLearn, V = root.SNEPalaceVideo;
  var h = D.h, clear = D.clear;

  var BOARD_LABELS = { paper: 'Paper', white: 'White', grid: 'Grid paper', glass: 'Glass', chalk: 'Chalkboard (dark)', blueprint: 'Blueprint (dark)' };
  var DIRECTIONS = [
    { id: 'forward', label: '➡ Forwards', title: 'In route order, the way you learned it.' },
    { id: 'backward', label: '⬅ Backwards', title: 'From the last place back to the first.' }
  ];
  // from / to = 0 mean "the first place" and "the last place", so a palace that grows is still taken whole
  var S = {
    id: '', openId: '', lib: null, loading: null, loader: null,
    o: { mode: 'study', reverse: false, from: 0, to: 0, character: 'standing', size: 'hd', board: 'paper', voice: true, captions: false, zones: true, photos: true, pause: 5 }
  };

  // ── small helpers ───────────────────────────────────────────────────────────────────────────────
  function msgOf(e) { return String((e && e.message) || e || 'Something went wrong.'); }
  function liveRecs(app) { return (app.recs() || []).filter(function (r) { return !r.deletedAt; }); }
  function loadPalace(app, id) {
    var open = app.palace();
    if (open && open.id === id) { return Promise.resolve(open); }
    return app.store().get(id).then(function (rec) { return rec ? P.normalize(rec.palace, { notes: [] }) : null; });
  }
  function clampNum(n, lo, hi) { n = Math.round(+n); if (!isFinite(n)) { n = lo; } return Math.max(lo, Math.min(hi, n)); }
  function pick(list, id) { for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return list[i]; } } return list[0]; }
  /** "about 3 minutes 20 seconds" (the time, rounded to 5 seconds, without the "about"). */
  function durationText(sec) {
    var s = Math.max(5, Math.round((+sec || 0) / 5) * 5), m = Math.floor(s / 60), r = s % 60;
    if (!m) { return s + ' seconds'; }
    return m + (m === 1 ? ' minute' : ' minutes') + (r ? ' ' + r + ' seconds' : '');
  }
  function sizeText(n) { return n >= 1048576 ? (Math.round(n / 104857.6) / 10) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  /** "Pictures: 2 icons, 1 emoji, 3 numbered circles, 1 station photo." ('' when there is nothing to say). */
  function picturesText(st) {
    var a = (st && st.art) || {}, parts = [];
    if (a.icon) { parts.push(D.plural(a.icon, 'icon')); }
    if (a.emoji) { parts.push(D.plural(a.emoji, 'emoji', 'emoji')); }
    if (a.svg) { parts.push(D.plural(a.svg, 'drawing')); }
    if (a.photo) { parts.push(D.plural(a.photo, 'item photo')); }
    if (a.badge) { parts.push(D.plural(a.badge, 'numbered circle')); }
    if (st && st.photos) { parts.push(D.plural(st.photos, 'station photo')); }
    return parts.length ? 'Pictures: ' + parts.join(', ') + '.' : '';
  }

  // ── the drawing library (whiteboard/library.js), loaded the first time the card opens ───────────
  function library() { return S.lib || root.SNEWhiteboardLibrary || null; }
  /** Tests (and pages that already have the library) can hand it over; null forgets it. */
  function setLibrary(lib) { S.lib = lib || null; S.loading = null; }
  /** Tests: replace the loader (a function that returns a Promise); null = the default one. */
  function setLoader(fn) { S.loader = typeof fn === 'function' ? fn : null; S.loading = null; }
  function loadScript(src) {
    return new Promise(function (resolve) {
      var d = root.document;
      if (!d || !d.head || !d.createElement) { resolve(false); return; }
      var s = d.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(true); };
      s.onerror = function () { resolve(false); };
      d.head.appendChild(s);
    });
  }
  /** Loads the drawing library once (the file is part of the extension). Resolves true when it is there, false when it could not be loaded. */
  function ensureLibrary() {
    if (library()) { return Promise.resolve(true); }
    if (S.loading) { return S.loading; }
    var load = S.loader || function () { return loadScript('../whiteboard/library.js'); };
    S.loading = Promise.resolve().then(load).then(function () {
      var ok = !!library();
      if (!ok) { S.loading = null; }
      return ok;
    }, function () { S.loading = null; return false; });
    return S.loading;
  }
  /** A function that says whether an icon name is in the icon set (null while the set is not loaded: the video then assumes it is). */
  function iconTester() {
    var A = root.PalaceArtUI, l = A && typeof A.lib === 'function' ? A.lib() : null;
    if (!l) { return null; }
    return function (name) { try { return !!l.icons.svg(l.lucide, name, {}); } catch (e) { return false; } };
  }
  /** The icon set is only needed when an item of the palace has an icon picture. */
  function iconsReady(p) {
    var A = root.PalaceArtUI;
    if (!A || typeof A.anyIcons !== 'function' || !A.anyIcons(p)) { return Promise.resolve(true); }
    return Promise.resolve(A.ensureIcons()).then(function () { return true; }, function () { return true; });
  }

  // ── the card ────────────────────────────────────────────────────────────────────────────────────
  function check(id, label, on, onChange) {
    var box = h('input', { type: 'checkbox', id: id, checked: !!on });
    box.addEventListener('change', function () { onChange(!!box.checked); });
    return h('label', { class: 'pal-row', for: id }, [box, h('span', { text: label })]);
  }
  function field(label, id, control, hint) {
    return h('div', { class: 'pal-field' }, [h('label', { for: id, text: label }), control, hint ? h('span', { class: 'pal-hint', text: hint }) : null]);
  }
  /** A group of toggle buttons that act as radio buttons. onPick(id) runs after the choice is marked. */
  function choices(label, list, value, idPrefix, onPick) {
    var el = h('div', { class: 'pal-row', role: 'radiogroup', 'aria-label': label }), btns = {};
    function mark(v) {
      Object.keys(btns).forEach(function (k) { var on = k === v ? 'true' : 'false'; btns[k].setAttribute('aria-pressed', on); btns[k].setAttribute('aria-checked', on); });
    }
    list.forEach(function (it) {
      var b = D.btn(it.label, { id: idPrefix + it.id, size: 'sm', pressed: it.id === value, title: it.title, onClick: function () { mark(it.id); onPick(it.id); } });
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', it.id === value ? 'true' : 'false');
      btns[it.id] = b;
      el.appendChild(b);
    });
    return el;
  }
  function option(value, text) { return h('option', { value: String(value), text: text }); }

  function videoCard(app) {
    var recs = liveRecs(app);
    var head = h('h3', { class: 'pal-h2', id: 'pal-vid-title', tabindex: '-1', text: 'Video of the walk' });
    if (!recs.length) {
      return h('section', { class: 'pal-card', id: 'pal-vid', 'aria-label': 'Video of the walk' }, [head,
        h('div', { class: 'pal-empty' }, [h('p', { text: 'You have no palace to make a video of yet.' }), D.btn('📚 Open the library', { onClick: function () { app.go('library'); } })])]);
    }
    var open = app.palace(), ids = recs.map(function (r) { return r.id; }), openId = open ? open.id : '';
    // opening another palace moves the card to it; a palace picked in the card stays until the open palace changes
    if (openId !== S.openId) {
      S.openId = openId;
      if (openId && ids.indexOf(openId) >= 0) { S.id = openId; S.o.from = 0; S.o.to = 0; }
    }
    var id = ids.indexOf(S.id) >= 0 ? S.id : (ids.indexOf(openId) >= 0 ? openId : ids[0]);
    if (id !== S.id) { S.id = id; S.o.from = 0; S.o.to = 0; }
    var o = S.o, out = null, seq = 0, total = 0;

    var sel = h('select', { class: 'sne-input', id: 'pal-vid-pick', 'aria-label': 'Palace to make a video of' }, recs.map(function (r) {
      return h('option', { value: r.id, text: r.title + (r.status === 'retired' ? ' (retired)' : ''), selected: r.id === id });
    }));
    sel.value = id;
    var fromSel = h('select', { class: 'sne-input', id: 'pal-vid-from', 'aria-label': 'First place of the video' });
    var toSel = h('select', { class: 'sne-input', id: 'pal-vid-to', 'aria-label': 'Last place of the video' });
    var charSel = h('select', { class: 'sne-input', id: 'pal-vid-character', 'aria-label': 'The character who walks' }, [option(o.character, o.character === 'standing' ? 'Standing person' : o.character)]);
    charSel.value = o.character;
    var sizeSel = h('select', { class: 'sne-input', id: 'pal-vid-size', 'aria-label': 'Picture size' }, V.SIZES.map(function (z) { return option(z.id, z.label); }));
    sizeSel.value = o.size;
    var boardSel = h('select', { class: 'sne-input', id: 'pal-vid-board', 'aria-label': 'Board' }, V.BOARDS.map(function (b) { return option(b, BOARD_LABELS[b] || b); }));
    boardSel.value = o.board;
    var pauseIn = h('input', { type: 'number', class: 'sne-input', id: 'pal-vid-pause', min: '1', max: '60', step: '1', value: String(o.pause), 'aria-label': 'Seconds to think at each place' });
    var pauseField = field('Seconds to think at each place', 'pal-vid-pause', pauseIn, 'The place is shown first; the items appear after this pause.');
    var modeBlurb = h('p', { class: 'pal-hint pal-muted', id: 'pal-vid-modeblurb' });
    var voiceHint = h('span', { class: 'pal-hint', id: 'pal-vid-voicehint' });
    var stats = h('p', { class: 'pal-lab', id: 'pal-vid-stats', role: 'status', 'aria-live': 'polite' });
    var pics = h('p', { class: 'pal-muted pal-small', id: 'pal-vid-pictures' });
    var notes = h('ul', { class: 'pal-vid-notes', id: 'pal-vid-notes', hidden: true });
    var status = h('p', { class: 'pal-muted pal-small', role: 'status', id: 'pal-vid-status', text: 'Making the video…' });
    var openBtn = D.btn('🎬 Open in the Whiteboard', { id: 'pal-vid-open', variant: 'primary', disabled: true, onClick: function () {
      if (!out) { return; }
      if (!openInWhiteboard(app, out)) { app.toast('The Whiteboard could not be opened here. Save the file and open it there.', 'warning'); }
    } });
    var saveBtn = D.btn('⬇ Save the file', { id: 'pal-vid-save', disabled: true, onClick: function () {
      if (!out) { return; }
      D.download(out.name, out.res.json, 'application/json');
      app.toast('Saved “' + out.name + '”.', 'success');
    } });

    function paintButtons() {
      var H = root.SNEHandoff, can = !!(H && typeof H.openFile === 'function');
      openBtn.disabled = !out || !can;
      openBtn.title = can ? '' : 'The Whiteboard cannot be opened from here. Save the file instead.';
      saveBtn.disabled = !out;
    }
    function paintPause() { pauseField.hidden = o.mode === 'study'; modeBlurb.textContent = pick(L.WALK_MODES, o.mode).blurb; }
    function paintCharacters() {
      var list = V.characters({ library: library() }), have = {};
      if (!list.length) { list = [{ id: 'standing', name: 'Standing person' }]; }
      clear(charSel);
      list.forEach(function (c) { have[c.id] = true; charSel.appendChild(option(c.id, c.name || c.id)); });
      if (!have[o.character]) { o.character = list[0].id; }
      charSel.value = o.character;
    }
    /** Fill the two place lists for the palace and show the range (0 = first / last stays "whole", even when the palace grows). */
    function paintRange(p) {
      var rt = P.route(p), n = rt.length;
      total = n;
      if (o.from > n) { o.from = 0; }
      if (o.to > n) { o.to = 0; }
      var from = o.from ? clampNum(o.from, 1, n) : 1, to = o.to ? clampNum(o.to, from, n) : n;
      [fromSel, toSel].forEach(function (s) {
        clear(s);
        rt.forEach(function (r) { s.appendChild(option(r.index, r.index + ' · ' + (r.station.name || 'Place ' + r.index))); });
      });
      fromSel.value = String(from);
      toSel.value = String(to);
    }
    function paintResult(res, p) {
      var st = res ? res.stats : null;
      stats.textContent = st ? [D.plural(st.stations, 'place'), D.plural(st.items, 'item'), D.plural(st.scenes, 'scene'), 'about ' + durationText(st.seconds), 'file ' + sizeText(res.json.length)].join(' · ') : '';
      pics.textContent = st ? picturesText(st) : '';
      clear(notes);
      (res ? res.notes : []).forEach(function (t) { notes.appendChild(h('li', { text: t })); });
      notes.hidden = !res || !res.notes.length;
      var s = p && p.settings ? p.settings : null;
      voiceHint.textContent = o.voice
        ? 'The voice' + (s ? ' (' + s.voiceLang + ', speed ' + s.rate + '×, from the palace settings)' : '') + ' is made in the Whiteboard: press Prepare voice-over under Project there (an export makes it too). It uses the voice chosen in Settings → Read aloud.'
        : 'No voice: the words are on the board' + (o.captions ? ' and in the captions.' : '. Turn on captions to show them as text too.');
    }
    function setStatus(text) { status.textContent = text; }
    function fail(text) { out = null; setStatus(text); paintResult(null, null); paintButtons(); }
    function buildOptions(p) {
      var n = P.route(p).length, from = o.from ? clampNum(o.from, 1, n) : 1, to = o.to ? clampNum(o.to, from, n) : n, st = p.settings || {};
      return { mode: o.mode, reverse: o.reverse, from: from, to: to, character: o.character, size: o.size, board: o.board, voice: o.voice, lang: st.voiceLang, rate: st.rate,
        captions: o.captions, zones: o.zones, photos: o.photos, pause: o.pause, library: library(), hasIcon: iconTester() };
    }
    function refresh() {
      var mine = ++seq;
      out = null;
      setStatus('Making the video…');
      paintButtons();
      loadPalace(app, sel.value).then(function (p) {
        if (mine !== seq) { return null; }
        if (!p) { fail('That palace was not found.'); return null; }
        if (!P.route(p).length) { paintRange(p); fail('This palace has no places to walk yet. Add some in the editor first.'); return null; }
        return ensureLibrary().then(function (ok) {
          if (mine !== seq) { return null; }
          if (!ok) { fail('The drawing library could not be loaded here, so the video cannot be made.'); return null; }
          paintCharacters();
          paintRange(p);
          return iconsReady(p).then(function () {
            if (mine !== seq) { return null; }
            var res = V.build(p, buildOptions(p));
            out = { res: res, name: V.fileName(p) };
            paintResult(res, p);
            setStatus('Ready: ' + out.name);
            paintButtons();
            return null;
          });
        });
      }).then(null, function (e) { if (mine === seq) { fail('The video could not be made: ' + msgOf(e)); } });
    }
    var later = D.debounce(refresh, 250);
    /** An option changed: the file on show is outdated, so it cannot be opened until the new one is made. */
    function changed(soon) {
      seq++;
      out = null;
      setStatus('Making the video…');
      paintButtons();
      if (soon) { later(); } else { refresh(); }
    }

    sel.addEventListener('change', function () { S.id = sel.value; o.from = 0; o.to = 0; changed(false); });
    fromSel.addEventListener('change', function () {
      var v = clampNum(fromSel.value, 1, total || 1), upTo = o.to || total;
      o.from = v > 1 ? v : 0;
      if (upTo < v) { o.to = v >= total ? 0 : v; }
      changed(false);
    });
    toSel.addEventListener('change', function () {
      var v = clampNum(toSel.value, 1, total || 1), start = o.from || 1;
      o.to = v < total ? v : 0;
      if (start > v) { o.from = v > 1 ? v : 0; }
      changed(false);
    });
    charSel.addEventListener('change', function () { o.character = charSel.value; changed(false); });
    sizeSel.addEventListener('change', function () { o.size = sizeSel.value; changed(false); });
    boardSel.addEventListener('change', function () { o.board = boardSel.value; changed(false); });
    pauseIn.addEventListener('input', function () {
      var v = Math.round(+pauseIn.value);
      if (isFinite(v) && v >= 1 && v <= 60) { o.pause = v; changed(true); }
    });
    pauseIn.addEventListener('change', function () { o.pause = clampNum(pauseIn.value, 1, 60); pauseIn.value = String(o.pause); changed(false); });

    var modes = choices('Kind of walk', L.WALK_MODES.map(function (m) { return { id: m.id, label: m.icon + ' ' + m.label, title: m.blurb }; }), o.mode, 'pal-vid-mode-',
      function (v) { o.mode = v; paintPause(); changed(false); });
    var dirs = choices('Direction', DIRECTIONS, o.reverse ? 'backward' : 'forward', 'pal-vid-dir-', function (v) { o.reverse = v === 'backward'; changed(false); });
    paintPause();
    paintResult(null, open && open.id === id ? open : null);

    var kids = [
      h('p', { class: 'pal-muted pal-small', text: 'A character walks from place to place and the walk is read out, with the pictures of your items. Play it in the Whiteboard, add a voice and save it as a video. Nothing is uploaded.' }),
      field('Palace', 'pal-vid-pick', sel),
      h('div', { class: 'pal-field' }, [h('span', { class: 'pal-lab', text: 'Kind of walk' }), modes, modeBlurb]),
      h('div', { class: 'pal-field' }, [h('span', { class: 'pal-lab', text: 'Direction' }), dirs]),
      h('div', { class: 'pal-vid-grid' }, [field('From place', 'pal-vid-from', fromSel), field('To place', 'pal-vid-to', toSel), field('Character', 'pal-vid-character', charSel),
        field('Picture size', 'pal-vid-size', sizeSel), field('Board', 'pal-vid-board', boardSel), pauseField]),
      h('div', { class: 'pal-field' }, [check('pal-vid-voice', 'Read it aloud when it plays', o.voice, function (v) { o.voice = v; changed(false); }), voiceHint]),
      check('pal-vid-captions', 'Show captions', o.captions, function (v) { o.captions = v; changed(false); }),
      check('pal-vid-zones', 'A title card for each room', o.zones, function (v) { o.zones = v; changed(false); }),
      check('pal-vid-photos', 'Show the photos of the places', o.photos, function (v) { o.photos = v; changed(false); }),
      stats, pics, notes, status,
      h('div', { class: 'pal-row' }, [openBtn, saveBtn])
    ];
    refresh();
    return h('section', { class: 'pal-card', id: 'pal-vid', 'aria-label': 'Video of the walk' }, [head].concat(kids));
  }

  /** Open the file in the Whiteboard. The call runs inside the click, so the browser lets the new tab open. → true when it was started. */
  function openInWhiteboard(app, out) {
    var H = root.SNEHandoff;
    if (!out || !H || typeof H.openFile !== 'function') { return false; }
    try {
      var r = H.openFile('whiteboard', out.name, out.res.json, { mime: 'application/json' });
      if (r && typeof r.then === 'function') {
        r.then(null, function (e) { app.toast('The Whiteboard could not be opened: ' + msgOf(e) + ' Save the file and open it there.', 'warning'); });
      }
      return true;
    } catch (e) { return false; }
  }

  /** The card for the Share view. redraw redraws the whole view. */
  function cards(app) { return [videoCard(app)]; }

  /** From the walk setup: remember what was chosen there (kind, direction, places) and show the Share view with this card. */
  function fromWalk(app, setup) {
    setup = setup || {};
    var p = app.palace(), o = S.o, n = p ? P.route(p).length : 0;
    if (p) { S.id = p.id; S.openId = p.id; }
    if (V.MODES.indexOf(setup.mode) >= 0) { o.mode = setup.mode; }
    o.reverse = setup.reverse === true;
    var a = Math.round(+setup.from), b = Math.round(+setup.to);
    o.from = a > 1 && (!n || a <= n) ? a : 0;
    o.to = b > 0 && (!n || b < n) ? b : 0;
    if (o.from && o.to && o.to < o.from) { o.to = o.from; }
    if (typeof setup.voice === 'boolean') { o.voice = setup.voice; }
    app.go('share', { focusVideo: true });
  }
  /** Scroll to the card and put the focus on its heading (after the walk setup handed over). */
  function focus() {
    var t = D.$('pal-vid-title');
    if (!t) { return false; }
    if (t.scrollIntoView) { t.scrollIntoView({ block: 'start' }); }
    if (t.focus) { t.focus(); }
    return true;
  }

  var api = { cards: cards, videoCard: videoCard, fromWalk: fromWalk, focus: focus, openInWhiteboard: openInWhiteboard, ensureLibrary: ensureLibrary, library: library,
    setLibrary: setLibrary, setLoader: setLoader, durationText: durationText, picturesText: picturesText, sizeText: sizeText, state: function () { return S; } };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceVideoUI = api;
}(typeof self !== 'undefined' ? self : this));
