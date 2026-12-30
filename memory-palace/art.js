/*
 * 🏛 Memory palace — pictures for items (browser): draw a picture tile, and let a person choose, change or remove the picture of an item
 * (an emoji or an icon in a colour, a photo, or a small drawing the AI sketches). Classic script (window.PalaceArtUI), also
 * module.exports for tests. Own code.
 *
 * A picture is only ever shown as <img src="data:…">, so a drawing can never run code. The icons come from the bundled Lucide set, which
 * is loaded the first time one is needed (ensureIcons); until then an icon is a quiet placeholder that is redrawn when the set is there.
 * The AI only sketches after a click, through SNEAI.run (Leak Guard applies), and nothing is stored before "Use this drawing".
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, A = root.SNEPalaceArt, P = root.SNEPalace, AI = root.SNEPalaceAI;
  var h = D.h;

  var S = { lucide: null, icons: null, loading: null, loader: null };

  function msgOf(e) { return String((e && e.message) || e || 'Something went wrong.'); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }

  // ── the icon set ─────────────────────────────────────────────────────────────────────────────────
  /** {lucide, icons} when both parts of the icon set are loaded, else null. */
  function lib() {
    var L = S.lucide || root.SNELucide || null, I = S.icons || root.SNEPresenterIcons || null;
    return L && L.icons && I && I.svg ? { lucide: L, icons: I } : null;
  }
  /** Tests (and pages that already have the icon set) can hand it over; (null, null) forgets it. */
  function setIcons(lucide, icons) { S.lucide = lucide || null; S.icons = icons || null; S.loading = null; }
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
  /** Loads the icon set once (the files are part of the extension). Resolves true when it is there, false when it could not be loaded. */
  function ensureIcons() {
    if (lib()) { return Promise.resolve(true); }
    if (S.loading) { return S.loading; }
    var load = S.loader || function () {
      return loadScript('../libs/lucide/icons.js').then(function (ok) { return ok ? loadScript('../presenter/js/icon-library-core.js') : false; });
    };
    S.loading = Promise.resolve().then(load).then(function () {
      var ok = !!lib();
      if (!ok) { S.loading = null; }
      return ok;
    }, function () { S.loading = null; return false; });
    return S.loading;
  }
  /** An image address for the art ('' when an icon cannot be drawn yet). */
  function url(art) {
    var l = lib();
    return art ? A.dataUrl(art, l ? { lucide: l.lucide, icons: l.icons } : {}) : '';
  }
  /** True when some item of the palace has an icon (so the icon set must be loaded before the pictures are drawn for print). */
  function anyIcons(p) {
    var found = false;
    P.route(p).forEach(function (r) { r.station.items.forEach(function (it) { if (it.art && it.art.kind === 'icon') { found = true; } }); });
    return found;
  }

  // ── a picture tile ───────────────────────────────────────────────────────────────────────────────
  /**
   * The picture of an item as a small tile. o: {size px (56), label, className, decorative}. A tile with no art is an empty box.
   * decorative = the picture sits inside something that already says what it is (a button): it is hidden from screen readers.
   */
  function tile(art, o) {
    o = o || {};
    var size = o.size > 0 ? Math.round(o.size) : 56;
    var props = { class: 'pal-art' + (o.className ? ' ' + o.className : ''), 'data-kind': art ? art.kind : 'none', style: { '--pal-art': size + 'px' } };
    if (o.decorative) { props['aria-hidden'] = 'true'; } else { props.role = 'img'; props['aria-label'] = o.label || (art ? 'Picture: ' + A.label(art) : 'No picture'); }
    var box = h('span', props);
    if (art && art.color) { box.setAttribute('data-color', art.color); }
    function paint() {
      D.clear(box);
      var u = art ? url(art) : '';
      if (u) {
        box.removeAttribute('data-wait');
        box.appendChild(h('img', { src: u, alt: '', draggable: 'false' }));
        return true;
      }
      if (art) { box.setAttribute('data-wait', 'true'); }
      box.appendChild(h('span', { class: 'pal-art-ph', text: art ? '…' : '' }));
      return false;
    }
    if (!paint() && art && art.kind === 'icon') {
      ensureIcons().then(function (ok) { if (ok) { paint(); } });
    }
    return box;
  }

  // ── the picker ───────────────────────────────────────────────────────────────────────────────────
  var TABS = [['ideas', 'Ideas'], ['emoji', 'Emoji'], ['icon', 'Icons'], ['photo', 'Photo'], ['drawing', 'Drawing']];
  var COLOR_TABS = { ideas: true, emoji: true, icon: true, drawing: true };

  function textOf(item) { return [item && item.text, item && item.detail, item && item.image].filter(Boolean).join(' '); }

  /**
   * The picture part of an item card. o: {item, station, key, read() → {item, station} (the latest text of the card), onChange(art | null),
   * announce(text)}. Returns the element; it keeps its own state, so the card around it need not be redrawn when the picture changes.
   */
  function picker(o) {
    o = o || {};
    var key = String(o.key || (o.item && o.item.id) || 'item');
    var V = {
      cur: o.item && o.item.art ? o.item.art : null, open: false, tab: 'ideas', color: 'pink', group: A.EMOJI[0].id, q: '',
      sketch: null, style: 'flat', wish: '', busy: false, tried: false, iconFail: false, run: 0, refs: {}
    };
    if (V.cur && V.cur.color) { V.color = V.cur.color; }
    var head = h('div', { class: 'pal-artpick-head' });
    var panel = h('div', { class: 'pal-artpick-panel', id: 'pal-art-panel-' + key });
    panel.hidden = true;
    var noteEl = h('p', { class: 'pal-artpick-note', role: 'status', 'aria-live': 'polite' });
    var node = h('div', { class: 'pal-artpick', 'data-key': key }, [head, panel, noteEl]);

    function now() {
      var r = typeof o.read === 'function' ? o.read() : null;
      return { item: (r && r.item) || o.item || {}, station: (r && r.station) || o.station || null };
    }
    function say(text, kind) {
      noteEl.textContent = text || '';
      noteEl.setAttribute('data-kind', kind || '');
    }
    function focusRef(name) { var el = V.refs[name]; if (el && el.focus) { el.focus(); } }
    function change(art) { if (typeof o.onChange === 'function') { o.onChange(art); } }

    /** A picture was chosen (or removed): tell the card, close the panel, say so. */
    function apply(art, said) {
      V.cur = art;
      if (art && (art.kind === 'emoji' || art.kind === 'icon')) { V.color = art.color; }
      V.open = false;
      V.sketch = null;
      V.run++;
      V.busy = false;
      change(art);
      paintHead();
      paintPanel();
      var text = said || (art ? 'Picture set: ' + A.label(art) + '.' : 'Picture removed.');
      say(text, 'ok');
      if (typeof o.announce === 'function') { o.announce(text); }
      focusRef('choose');
    }

    function paintHead() {
      D.clear(head);
      var choose = D.btn(V.open ? 'Close' : (V.cur ? 'Change picture' : 'Add a picture'), { size: 'sm', id: 'pal-art-choose-' + key });
      choose.setAttribute('aria-expanded', String(V.open));
      choose.setAttribute('aria-controls', 'pal-art-panel-' + key);
      choose.addEventListener('click', function () {
        V.open = !V.open;
        V.tried = false;
        paintHead();
        paintPanel();
        if (V.open) { focusRef('tab-' + V.tab); } else { focusRef('choose'); }
      });
      V.refs.choose = choose;
      head.appendChild(tile(V.cur, { size: 56 }));
      head.appendChild(h('div', { class: 'pal-grow pal-artpick-text' }, [
        h('b', { text: V.cur ? 'Picture' : 'No picture yet' }),
        h('span', { class: 'pal-hint', text: V.cur ? A.label(V.cur) : 'An emoji, a small drawing or a photo makes this item easier to recall.' })
      ]));
      head.appendChild(choose);
      if (V.cur) {
        head.appendChild(D.btn('Remove', { size: 'sm', variant: 'ghost', id: 'pal-art-remove-' + key, ariaLabel: 'Remove the picture of this item', onClick: function () { apply(null); } }));
      }
    }

    // ── tabs ──
    function indexOfTab(id) { var k = 0; TABS.forEach(function (t, i) { if (t[0] === id) { k = i; } }); return k; }
    function pickTab(id, focus) {
      V.tab = id;
      V.tried = false;
      paintPanel();
      if (focus) { focusRef('tab-' + id); }
    }
    function tabKey(e, id) {
      var i = indexOfTab(id), j = -1;
      if (e.key === 'ArrowRight') { j = (i + 1) % TABS.length; } else if (e.key === 'ArrowLeft') { j = (i + TABS.length - 1) % TABS.length; } else if (e.key === 'Home') { j = 0; } else if (e.key === 'End') { j = TABS.length - 1; }
      if (j < 0) { return; }
      if (e.preventDefault) { e.preventDefault(); }
      pickTab(TABS[j][0], true);
    }
    function tabsRow() {
      var row = h('div', { class: 'pal-artpick-tabs', role: 'tablist', 'aria-label': 'Where the picture comes from' });
      TABS.forEach(function (t) {
        var on = V.tab === t[0];
        var b = h('button', { type: 'button', class: 'pal-artpick-tab', role: 'tab', id: 'pal-art-tab-' + t[0] + '-' + key, 'aria-selected': String(on), 'aria-controls': 'pal-art-body-' + key, tabindex: on ? '0' : '-1', text: t[1] });
        b.addEventListener('click', function () { pickTab(t[0], true); });
        b.addEventListener('keydown', function (e) { tabKey(e, t[0]); });
        V.refs['tab-' + t[0]] = b;
        row.appendChild(b);
      });
      return row;
    }

    // ── a grid of art candidates ──
    function option(a) {
      var b = h('button', { type: 'button', class: 'pal-artpick-opt', 'aria-label': 'Use ' + A.label(a), title: A.label(a), 'data-kind': a.kind }, [tile(a, { size: 48, decorative: true })]);
      b.addEventListener('click', function () { apply(a); });
      return b;
    }
    function grid(arts, label) {
      var g = h('div', { class: 'pal-artpick-grid', role: 'group', 'aria-label': label });
      arts.forEach(function (a) { if (a) { g.appendChild(option(a)); } });
      return g;
    }
    function candidate(c) { return c.kind === 'emoji' ? A.fromEmoji(c.emoji, c.color) : A.fromIcon(c.name, c.color); }

    function ideas(body) {
      var l = lib();
      if (!l && !V.tried) {
        V.tried = true;
        ensureIcons().then(function (ok) { if (ok && V.open && V.tab === 'ideas') { paintPanel(); } });
      }
      var list = A.suggest(now().item, { color: V.color, limit: 8, lucide: l ? l.lucide : undefined, icons: l ? l.icons : undefined });
      body.appendChild(h('p', { class: 'pal-hint', text: 'Pictures that fit the words of this item. Pick one, or look at the other tabs.' }));
      if (!list.length) {
        body.appendChild(h('p', { class: 'pal-muted', text: 'Nothing obvious fits yet. Write the item first, or try the Emoji or Icons tab.' }));
        return;
      }
      body.appendChild(grid(list.map(candidate), 'Ideas for this item'));
    }

    function emoji(body) {
      var chips = h('div', { class: 'pal-artpick-chips', role: 'group', 'aria-label': 'Emoji themes' });
      A.EMOJI.forEach(function (g) {
        chips.appendChild(D.btn(g.label, { size: 'sm', variant: V.group === g.id ? 'primary' : 'ghost', pressed: V.group === g.id, id: 'pal-art-group-' + g.id + '-' + key, onClick: function () { V.group = g.id; paintPanel(); } }));
      });
      var grp = A.EMOJI.filter(function (g) { return g.id === V.group; })[0] || A.EMOJI[0];
      var g2 = h('div', { class: 'pal-artpick-grid pal-artpick-emojis', role: 'group', 'aria-label': grp.label });
      grp.list.forEach(function (e) {
        var b = h('button', { type: 'button', class: 'pal-artpick-emoji', 'aria-label': 'Emoji ' + e, title: e, text: e });
        b.addEventListener('click', function () { apply(A.fromEmoji(e, V.color)); });
        g2.appendChild(b);
      });
      body.appendChild(chips);
      body.appendChild(g2);
    }

    function iconTab(body) {
      var input = h('input', { type: 'search', class: 'sne-input', id: 'pal-art-search-' + key, placeholder: 'Search the icons, for example: key, cat, rocket', 'aria-label': 'Search the icons', value: V.q });
      var info = h('p', { class: 'pal-hint', 'aria-live': 'polite' });
      var results = h('div', { class: 'pal-artpick-grid', role: 'group', 'aria-label': 'Icons' });
      function fill() {
        D.clear(results);
        var l = lib();
        if (!l) { info.textContent = V.iconFail ? 'The icon set could not be loaded here. Use an emoji or a drawing instead.' : 'Loading the icons…'; return; }
        var q = V.q.trim();
        var names = q ? l.icons.search(l.lucide, q, 48) : A.suggestIcons(textOf(now().item), l.lucide, l.icons, 24);
        info.textContent = names.length ? (q ? plural(names.length, 'icon') + ' found.' : 'Icons that fit this item. Type a word to search all icons.')
          : (q ? 'No icon for "' + q + '". Try another word.' : 'Type a word to search the icons.');
        names.forEach(function (n) { var a = A.fromIcon(n, V.color); if (a) { results.appendChild(option(a)); } });
      }
      input.addEventListener('input', function () { V.q = input.value; fill(); });
      V.refs['icon-search'] = input;
      body.appendChild(h('div', { class: 'pal-field' }, [h('label', { text: 'Search', for: 'pal-art-search-' + key }), input]));
      body.appendChild(info);
      body.appendChild(results);
      fill();
      if (!lib() && !V.tried) {
        V.tried = true;
        ensureIcons().then(function (ok) {
          V.iconFail = !ok;
          if (V.open && V.tab === 'icon') { paintPanel(); }
        });
      }
    }

    function photo(body) {
      var file = h('input', { type: 'file', class: 'pal-artpick-file', id: 'pal-art-file-' + key, 'aria-label': 'Choose a photo for this item', accept: 'image/*' });
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) { return; }
        say('Reading the photo…');
        D.imageToData(f, 480).then(function (r) {
          var a = A.fromPhoto(r && r.data);
          if (!a) { say('That photo is too large to store, even after shrinking it. Try a smaller one.', 'warn'); return; }
          apply(a, 'Photo added.');
        }, function (e) { say(msgOf(e), 'warn'); });
      });
      V.refs.file = file;
      body.appendChild(h('p', { class: 'pal-hint', text: 'Choose a photo from your computer. It is shrunk to about 480 pixels and stays in this browser.' }));
      body.appendChild(file);
    }

    // ── the AI sketch ──
    function draw() {
      if (V.busy) { return; }
      var cx = now();
      if (!cx.item.text && !cx.item.detail && !cx.item.image) { say('Write the item first, so the AI knows what to draw.', 'warn'); return; }
      var inp = AI.sketchInput(cx.item, cx.station, { style: V.style, color: V.color, instruction: V.wish });
      var token = ++V.run;
      V.busy = true;
      V.sketch = null;
      paintPanel();
      say('Drawing…');
      Promise.resolve().then(function () { return root.SNEAI.run(AI.TASKS.sketch, inp.text, { leakLabel: 'the item' }); }).then(function (text) {
        if (token !== V.run) { return; }
        V.busy = false;
        var r = AI.parseSketch(text), svg = r.svg;
        if (r.error) { say(r.error, 'warn'); paintPanel(); return; }
        if (root.SNEImageGen && root.SNEImageGen.sanitizeSvg) { svg = root.SNEImageGen.sanitizeSvg(svg); }
        var a = svg ? A.fromSvg(svg) : null;
        if (!a) { say('The drawing was not usable. Try again, or pick another style.', 'warn'); paintPanel(); return; }
        V.sketch = a;
        say(r.title ? 'Drawing ready: ' + r.title + '.' : 'Drawing ready.', 'ok');
        paintPanel();
        focusRef('use');
      }, function (e) {
        if (token !== V.run) { return; }
        V.busy = false;
        say(e && e.cancelled ? 'Stopped.' : 'The AI could not draw this: ' + msgOf(e), e && e.cancelled ? '' : 'warn');
        paintPanel();
      });
    }
    function drawing(body) {
      var can = !!(root.SNEAI && root.SNEAI.run && AI && AI.sketchInput);
      body.appendChild(h('p', { class: 'pal-hint', text: 'The AI draws one small picture for this item. Nothing is used until you press "Use this drawing".' }));
      var styles = (AI && AI.SKETCH_STYLES) || [];
      var style = h('select', { class: 'sne-select', id: 'pal-art-style-' + key, 'aria-label': 'Drawing style' }, styles.map(function (s) { return h('option', { value: s.id, text: s.label, selected: s.id === V.style }); }));
      style.addEventListener('change', function () { V.style = style.value; });
      var wish = h('input', { type: 'text', class: 'sne-input', id: 'pal-art-wish-' + key, placeholder: 'Optional wish, for example: make it funnier', 'aria-label': 'Your wish for the drawing', value: V.wish });
      wish.addEventListener('input', function () { V.wish = wish.value; });
      body.appendChild(h('div', { class: 'pal-field' }, [h('label', { text: 'Style', for: 'pal-art-style-' + key }), style]));
      body.appendChild(h('div', { class: 'pal-field' }, [h('label', { text: 'Your wish', for: 'pal-art-wish-' + key }), wish]));
      var go = D.btn(V.sketch ? '✨ Draw another' : '✨ Draw a sketch', { variant: 'primary', size: 'sm', id: 'pal-art-sketch-' + key, disabled: !can || V.busy, onClick: draw });
      V.refs.draw = go;
      body.appendChild(h('div', { class: 'pal-row' }, [go, can ? null : h('span', { class: 'pal-hint', text: 'The AI helper is not available in this window.' })]));
      var out = h('div', { class: 'pal-artpick-sketch' });
      if (V.busy) { out.appendChild(h('p', { class: 'pal-muted', text: 'Drawing…' })); }
      if (V.sketch) {
        var use = D.btn('Use this drawing', { variant: 'primary', size: 'sm', id: 'pal-art-use-' + key, onClick: function () { apply(V.sketch, 'Drawing added.'); } });
        V.refs.use = use;
        out.appendChild(tile(V.sketch, { size: 128, label: 'The sketch the AI drew' }));
        out.appendChild(h('div', { class: 'pal-row' }, [use]));
      }
      body.appendChild(out);
    }

    // ── colours ──
    function colors() {
      var row = h('div', { class: 'pal-artpick-colors', role: 'group', 'aria-label': V.tab === 'drawing' ? 'Main colour of the drawing' : 'Colour of the picture' });
      row.appendChild(h('span', { class: 'pal-hint', text: V.tab === 'drawing' ? 'Main colour' : 'Colour' }));
      A.COLORS.forEach(function (c) {
        var b = h('button', { type: 'button', class: 'pal-swatch', id: 'pal-art-color-' + key + '-' + c, 'aria-label': c, title: c, 'aria-pressed': String(V.color === c), 'data-color': c, style: { background: A.hex(c) } });
        b.addEventListener('click', function () {
          V.color = c;
          if (V.tab !== 'drawing' && V.cur && (V.cur.kind === 'emoji' || V.cur.kind === 'icon')) {
            V.cur = A.recolor(V.cur, c);
            change(V.cur);
            paintHead();
            say('Colour changed.', 'ok');
          }
          paintPanel();
          focusRef('color-' + c);
        });
        V.refs['color-' + c] = b;
        row.appendChild(b);
      });
      return row;
    }

    function paintPanel() {
      D.clear(panel);
      V.refs = { choose: V.refs.choose };
      panel.hidden = !V.open;
      if (!V.open) { return; }
      panel.appendChild(tabsRow());
      var body = h('div', { class: 'pal-artpick-body', role: 'tabpanel', id: 'pal-art-body-' + key, 'aria-labelledby': 'pal-art-tab-' + V.tab + '-' + key });
      ({ ideas: ideas, emoji: emoji, icon: iconTab, photo: photo, drawing: drawing })[V.tab](body);
      panel.appendChild(body);
      if (COLOR_TABS[V.tab]) { panel.appendChild(colors()); }
    }

    paintHead();
    paintPanel();
    return node;
  }

  // ── the image prompt of a station ────────────────────────────────────────────────────────────────
  function stationOf(app, id) {
    var p = app && app.palace ? app.palace() : null, hit = p ? P.find(p, id) : null;
    return hit && hit.type === 'station' ? hit.station : null;
  }
  /** A prompt the way the palace stores it: \n line breaks, no spaces at the end of a line, no blank lines around it. */
  function tidyText(v) { return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, ''); }
  /** Puts the prompt on the clipboard and says so; when the clipboard is not available the text is selected so it can be copied by hand. */
  function copyText(app, text, field) {
    var nav = root.navigator;
    function fail(msg) { app.toast(msg, 'warning'); if (field && field.select) { field.select(); } }
    if (!String(text).trim()) { app.toast('There is no prompt to copy yet.', 'warning'); return Promise.resolve(); }
    if (nav && nav.clipboard && nav.clipboard.writeText) {
      return nav.clipboard.writeText(text).then(function () { app.toast('The prompt is on the clipboard.', 'success'); },
        function () { fail('This page may not use the clipboard. The prompt is selected: copy it yourself.'); });
    }
    fail('The clipboard is not available here. The prompt is selected: copy it yourself.');
    return Promise.resolve();
  }
  /** The default way to keep a prompt: one undo step on the open palace (the builder passes its own save, which keeps the editor in place). */
  function savePrompt(app, id, text) {
    var p = app.palace();
    if (p) { app.update(P.updateStation(p, id, { imagePrompt: text }), { label: 'Change an image prompt', source: 'art' }); }
  }
  var PROMPT_NOTE = {
    stored: 'Saved with this station. It stays as written when you change the items.',
    auto: 'Written from this station and its items, so it follows them when they change. Save it to keep this exact text.',
    edited: 'Changed, not saved yet. Press "Save this prompt" to keep it.'
  };
  /**
   * The dialog with the image prompt of one station. o: {app, id, save(text) (optional)}. The prompt is plain text for an image model of
   * the person's own choice; the page sends nothing. "Save this prompt" keeps the text with the station; an empty text, or the automatic
   * one, keeps nothing, so the prompt follows the items again. Returns the dialog, or null when the station is gone.
   */
  function openPrompt(o) {
    var app = o.app, id = o.id, s0 = stationOf(app, id);
    if (!s0) { return null; }
    var write = typeof o.save === 'function' ? o.save : function (text) { savePrompt(app, id, text); };
    var first = A.stationPrompt(s0), V = { shown: first.text, stored: first.stored };
    var field = h('textarea', { class: 'sne-input pal-prompt-text', id: 'pal-prompt-text', rows: 12, spellcheck: 'false', 'aria-label': 'Prompt for an image model', 'aria-describedby': 'pal-prompt-note' });
    field.value = first.text;
    var note = h('p', { class: 'pal-muted pal-small', id: 'pal-prompt-note', role: 'status' });
    function current() { return stationOf(app, id) || s0; }
    function paint() {
      note.textContent = tidyText(field.value) !== tidyText(V.shown) ? PROMPT_NOTE.edited : V.stored ? PROMPT_NOTE.stored : PROMPT_NOTE.auto;
    }
    /** Saves what is in the box: the text itself, or nothing when it is empty or the automatic one. Returns what was kept ('' = nothing). */
    function keep() {
      var text = tidyText(field.value), own = text && text !== tidyText(A.autoPrompt(current())) ? text : '';
      write(own);
      var now = A.stationPrompt(current());
      V.shown = now.text;
      V.stored = now.stored;
      field.value = now.text;
      paint();
      return own;
    }
    field.addEventListener('input', paint);
    var dlg = D.dialog({
      title: 'Image prompt: ' + (s0.name || 'Station'),
      size: 'lg',
      body: h('div', { class: 'pal-prompt' }, [
        h('p', { class: 'pal-muted pal-small', text: 'Copy this prompt into an image model of your choice, then add the picture it makes as the photo of this station. This page sends nothing.' }),
        h('div', { class: 'pal-field' }, [h('label', { for: 'pal-prompt-text', text: 'Prompt' }), field]),
        note
      ]),
      actions: [
        { label: 'Copy', variant: 'primary', onClick: function () { copyText(app, field.value, field); return false; } },
        { label: 'Save this prompt', onClick: function () {
          var own = keep();
          app.toast(own ? 'The prompt is saved with this station.' : 'No own prompt is kept: it is written from the station again.', own ? 'success' : 'info');
          return false;
        } },
        { label: 'Use the automatic prompt', onClick: function () { field.value = A.autoPrompt(current()); paint(); return false; } },
        { label: 'Close', value: null }
      ]
    });
    paint();
    return dlg;
  }
  /**
   * The 🎨 button of a station: it opens the image prompt. o: {app, id (the station), save(text) (optional)}. data-saved says whether the
   * station keeps a prompt of its own; the button reads the station again every time it is used.
   */
  function promptButton(o) {
    var app = o.app, id = o.id;
    var b = D.btn('🎨', { size: 'sm', className: 'sne-btn--icon pal-prompt-btn', id: 'pal-prompt-' + id, ariaLabel: 'Image prompt for this station' });
    function paint() {
      var s = stationOf(app, id), saved = !!(s && A.stationPrompt(s).stored);
      b.setAttribute('data-saved', saved ? 'true' : 'false');
      b.setAttribute('title', saved ? 'Image prompt: the saved text to give an image model' : 'Image prompt: text to give an image model so it can draw this station');
    }
    b.addEventListener('click', function () {
      var d = openPrompt({ app: app, id: id, save: o.save });
      if (d) { d.result.then(paint); }
    });
    paint();
    return b;
  }

  var api = { tile: tile, picker: picker, ensureIcons: ensureIcons, setIcons: setIcons, setLoader: setLoader, url: url, lib: lib, anyIcons: anyIcons, TABS: TABS, openPrompt: openPrompt, promptButton: promptButton };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceArtUI = api;
}(typeof self !== 'undefined' ? self : this));
