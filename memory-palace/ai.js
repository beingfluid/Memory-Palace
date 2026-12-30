/*
 * 🏛 Memory palace — AI helpers (browser): build a whole palace from a topic, a text, a list of items or a place; write vivid pictures
 * for items; ask the coach about the open palace. Classic script (window.PalaceAI). Own code.
 *
 * Every AI call goes through SNEAI.run (Leak Guard applies) with the task ids of shared/memory-palace-ai.js. Nothing is applied before
 * the person has seen a preview: a new palace is only created after "Create palace", pictures only replace what the boxes say, and a
 * version of the old palace is kept first (app.replace).
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, C = root.SNEPalace, AI = root.SNEPalaceAI;
  var h = D.h;

  function msgOf(e) { return String((e && e.message) || e || 'Something went wrong.'); }
  function usable(app) {
    if (root.SNEAI && root.SNEAI.run && AI && C) { return true; }
    app.toast('The AI helper is not available in this window.', 'warning');
    return false;
  }
  function call(task, input, label) { return root.SNEAI.run(task, input, { leakLabel: label }); }
  function stopError() { var e = new Error('Stopped.'); e.cancelled = true; return e; }
  function fld(label, control, hint) {
    return h('div', { class: 'pal-field' }, [h('label', { text: label }), control, hint ? h('span', { class: 'pal-hint', text: hint }) : null]);
  }
  function select(options, value) {
    return h('select', { class: 'sne-select' }, options.map(function (o) { return h('option', { value: o[0], text: o[1], selected: o[0] === value }); }));
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }

  /** A small waiting dialog: set(text) changes the line, stopped() says whether Cancel was pressed, close() ends it. */
  function progress(title, onStop) {
    var line = h('p', { class: 'pal-muted', text: 'Starting…', 'aria-live': 'polite' });
    var state = { stop: false };
    var d = D.dialog({ title: title, body: h('div', {}, [line]), actions: [{ label: 'Cancel', value: 'cancel', onClick: function () { state.stop = true; if (onStop) { onStop(); } } }] });
    return {
      set: function (t) { line.textContent = t; },
      stopped: function () { return state.stop; },
      close: function () { if (d && d.close) { d.close(); } }
    };
  }

  // ── the style / options both dialogs share ───────────────────────────────────────────────────────
  function styleControls(def) {
    def = def || {};
    var style = select(AI.STYLES.map(function (s) { return [s.id, s.label]; }), def.style || 'vivid');
    var custom = h('input', { type: 'text', class: 'sne-input', placeholder: 'Describe the style in your own words', value: def.styleText || '' });
    var hint = h('span', { class: 'pal-hint', text: '' });
    var sync = function () {
      var s = null;
      AI.STYLES.forEach(function (x) { if (x.id === style.value) { s = x; } });
      hint.textContent = s ? s.hint : '';
      custom.hidden = style.value !== 'custom';
    };
    style.addEventListener('change', sync);
    sync();
    return { style: style, custom: custom, node: h('div', { class: 'pal-field' }, [h('label', { text: 'Picture style' }), style, custom, hint]) };
  }

  // ── build a palace ───────────────────────────────────────────────────────────────────────────────
  /** The dialog: what to build it from. o: {topic, source, items, place}. */
  function openBuild(app, o) {
    o = o || {};
    if (!usable(app)) { return; }
    var topic = h('input', { type: 'text', class: 'sne-input', value: o.topic || '', placeholder: 'For example: the planets, or Spanish verbs' });
    var source = h('textarea', { class: 'sne-input', rows: 5, placeholder: 'Paste a text and the AI picks what is worth memorising. Optional.' });
    source.value = o.source || '';
    var items = h('textarea', { class: 'sne-input', rows: 4, placeholder: 'One item per line, for example "Mercury — closest to the sun". Optional.' });
    items.value = o.items || '';
    var place = h('textarea', { class: 'sne-input', rows: 3, placeholder: 'Describe a place you know, or leave it empty and the AI designs one that fits. Optional.' });
    place.value = o.place || '';
    var method = select(C.METHODS.map(function (m) { return [m.id, m.label]; }), 'real');
    var per = select([['1', 'One item per station'], ['2', 'Two items per station'], ['3', 'Three items per station']], '2');
    var count = h('input', { type: 'number', class: 'sne-input', min: 1, max: 150, placeholder: 'Automatic' });
    var language = h('input', { type: 'text', class: 'sne-input', placeholder: 'The language of your text' });
    var interests = h('input', { type: 'text', class: 'sne-input', placeholder: 'Films, people or hobbies to use in the pictures' });
    var sc = styleControls();
    var body = h('div', { class: 'pal-aiform' }, [
      h('p', { class: 'pal-muted', text: 'Give a topic, a text, your own items, a place, or any mix. You see the result before anything is saved.' }),
      fld('Topic', topic), fld('Text to learn from', source), fld('Your own items', items), fld('Your place', place),
      h('div', { class: 'pal-row' }, [fld('Kind of palace', method), fld('Items per station', per), fld('Stations', count, 'Leave empty to let the AI decide.')]),
      sc.node, fld('Language', language), fld('Your interests', interests)
    ]);
    D.dialog({
      title: '✨ Build a palace with AI', body: body, size: 'lg',
      actions: [
        { label: 'Cancel', value: null },
        { label: '✨ Build', variant: 'primary', value: 'build', onClick: function () {
          var v = { topic: topic.value.trim(), source: source.value.trim(), items: items.value, place: place.value.trim(), method: method.value,
            perStation: Number(per.value) || 2, stations: count.value ? Number(count.value) : 0, style: sc.style.value, styleText: sc.custom.value.trim(),
            language: language.value.trim(), interests: interests.value.trim() };
          if (!v.topic && !v.source && !v.items.trim() && !v.place) { app.toast('Give a topic, a text, some items or a place first.', 'warning'); return false; }
          setTimeout(function () { runBuild(app, v); }, 0);
          return true;
        } }
      ]
    });
  }

  /** Read the text in pieces (palace-extract), and merge what the pieces found. → Promise<{items, title, topic, notes}> */
  function extractAll(v, pg, st) {
    var pieces = AI.splitSource(v.source), results = [];
    return pieces.reduce(function (chain, piece, i) {
      return chain.then(function () {
        if (st.stop) { throw stopError(); }
        pg.set('Reading the text, part ' + (i + 1) + ' of ' + pieces.length + '…');
        return call(AI.TASKS.extract, AI.extractInput({ source: piece, part: i + 1, parts: pieces.length, language: v.language, purpose: v.topic }), 'the text to learn from').then(function (text) {
          results.push(AI.parseExtract(text));
        });
      });
    }, Promise.resolve()).then(function () { return AI.mergeExtracts(results); });
  }
  function runImages(p, pg, st, notes, v) {
    var entries = AI.selectItems(p, 'empty'), q = p;
    var list = AI.batches(entries, AI.IMAGE_BATCH);
    return list.reduce(function (chain, batch, i) {
      return chain.then(function () {
        if (st.stop) { throw stopError(); }
        pg.set('Writing pictures, part ' + (i + 1) + ' of ' + list.length + '…');
        var inp = AI.imagesInput(q, { entries: batch, style: v.style, styleText: v.styleText, language: v.language, interests: v.interests });
        return call(AI.TASKS.images, inp.text, 'the items').then(function (text) {
          var r = AI.parseImages(text, inp.map);
          if (r.error) { notes.push('Part ' + (i + 1) + ': ' + r.error); return; }
          q = AI.applyImages(q, r.images, {}).palace;
        }, function (e) { if (e && e.cancelled) { throw e; } notes.push('Pictures for part ' + (i + 1) + ' could not be written: ' + msgOf(e)); });
      });
    }, Promise.resolve()).then(function () { return q; });
  }

  function runBuild(app, v) {
    var st = { stop: false };
    var pg = progress('✨ Building your palace', function () { st.stop = true; });
    var notes = [], items = C.parseItemLines(v.items || '');
    var pieces = AI.splitSource(v.source);
    var title = v.topic;
    var start = pieces.length ? extractAll(v, pg, st) : Promise.resolve(null);
    start.then(function (ex) {
      if (ex) {
        ex.notes.forEach(function (n) { notes.push(n); });
        items = items.concat(ex.items);
        if (!title) { title = ex.title; }
        if (!v.topic && ex.topic) { v.topic = ex.topic; }
        if (!items.length) { throw new Error('The text gave no items to place.'); }
      }
      if (st.stop) { throw stopError(); }
      var quick = !v.place && items.length <= AI.QUICK_ITEMS;
      if (quick) {
        pg.set('Designing the palace…');
        var inp = AI.buildInput({ topic: v.topic, source: ex ? '' : v.source, items: items, method: v.method, perStation: v.perStation, stations: v.stations,
          style: v.style, styleText: v.styleText, language: v.language, interests: v.interests });
        return call(AI.TASKS.build, inp, 'your topic and items').then(function (text) {
          var r = AI.parseBuild(text, { items: items, method: v.method, topic: v.topic, title: title, perStation: v.perStation });
          if (r.error) { throw new Error(r.error); }
          r.notes.forEach(function (n) { notes.push(n); });
          return r.palace;
        });
      }
      pg.set('Designing the route…');
      var si = AI.stationsInput({ place: v.place || ('A place that fits the topic: ' + (v.topic || 'the items')), method: v.method, perStation: v.perStation, stations: v.stations, itemCount: items.length, language: v.language });
      return call(AI.TASKS.stations, si, 'your place').then(function (text) {
        var r = AI.parseStations(text);
        if (r.error) { throw new Error(r.error); }
        r.notes.forEach(function (n) { notes.push(n); });
        var p = C.fromSeed({ title: title || 'My memory palace', topic: v.topic, method: v.method, zones: r.zones });
        if (items.length) {
          var d = C.distributeItems(p, items, { mode: 'fill-up', perStation: v.perStation, createStations: true });
          p = d.palace;
          if (d.overflow) { notes.push(d.overflow + ' item(s) did not fit and were left out.'); }
        }
        return runImages(p, pg, st, notes, v);
      });
    }).then(function (palace) {
      pg.close();
      previewBuild(app, palace, notes);
    }, function (e) {
      pg.close();
      if (e && e.cancelled) { app.toast('Stopped. Nothing was created.'); return; }
      app.toast('The palace could not be built: ' + msgOf(e), 'warning');
    });
  }
  function previewBuild(app, palace, notes) {
    var s = C.stats(palace), rows = [];
    rows.push(h('p', { text: '“' + palace.title + '” has ' + plural(s.stations, 'station') + ' and ' + plural(s.items, 'item') + '.' }));
    rows.push(h('ol', { class: 'pal-aiprev' }, C.route(palace).slice(0, 400).map(function (r) {
      var first = r.station.items[0];
      return h('li', { text: r.zone.name + ' · ' + r.station.name + (first ? ' — ' + (first.text || first.detail) + (first.image ? ' (' + first.image + ')' : '') : '') });
    })));
    if (notes.length) { rows.push(h('ul', { class: 'pal-imp-notes' }, notes.map(function (n) { return h('li', { text: n }); }))); }
    D.dialog({
      title: 'Your new palace', body: h('div', {}, rows), size: 'lg',
      actions: [
        { label: 'Discard', value: null },
        { label: 'Create palace', variant: 'primary', value: 'create', onClick: function () {
          app.create(palace, { view: 'build' }).then(function () { app.toast('Created “' + palace.title + '”.', 'success'); }, function (e) { app.toast('The palace could not be saved: ' + msgOf(e), 'warning'); });
          return true;
        } }
      ]
    });
  }

  // ── pictures ─────────────────────────────────────────────────────────────────────────────────────
  /** Write pictures for items of the open palace. o: {ids: [itemId…]} or {which: 'empty' | 'weak' | 'all'}. */
  function openImages(app, o) {
    o = o || {};
    if (!usable(app)) { return; }
    var p = app.palace();
    if (!p) { app.toast('Open a palace first.', 'warning'); return; }
    var which = o.ids && o.ids.length ? { ids: o.ids } : (o.which || 'empty');
    var entries = AI.selectItems(p, which, {});
    if (!entries.length) { app.toast(which === 'empty' ? 'Every item already has a picture.' : 'There is nothing to write a picture for.'); return; }
    var sc = styleControls();
    var alts = select([['1', 'One picture per item'], ['2', 'Two to choose from'], ['3', 'Three to choose from']], '1');
    var instruction = h('input', { type: 'text', class: 'sne-input', placeholder: 'For example: use my kitchen, or make them funnier' });
    var interests = h('input', { type: 'text', class: 'sne-input', placeholder: 'Films, people or hobbies to use in the pictures' });
    var calls = AI.batches(entries, AI.IMAGE_BATCH).length;
    var body = h('div', { class: 'pal-aiform' }, [
      h('p', { text: plural(entries.length, 'picture') + ' will be written, in ' + plural(calls, 'AI call') + '. Existing pictures are only replaced if you tick them afterwards.' }),
      sc.node, fld('How many to choose from', alts), fld('Extra wish', instruction), fld('Your interests', interests)
    ]);
    D.dialog({
      title: '✨ Write pictures with AI', body: body, size: 'lg',
      actions: [
        { label: 'Cancel', value: null },
        { label: '✨ Write ' + plural(entries.length, 'picture'), variant: 'primary', value: 'go', onClick: function () {
          var opt = { style: sc.style.value, styleText: sc.custom.value.trim(), alternatives: Number(alts.value) || 1, instruction: instruction.value.trim(), interests: interests.value.trim() };
          setTimeout(function () { runImagesFor(app, entries, opt); }, 0);
          return true;
        } }
      ]
    });
  }
  function runImagesFor(app, entries, opt) {
    var st = { stop: false }, pg = progress('✨ Writing pictures', function () { st.stop = true; });
    var list = AI.batches(entries, AI.IMAGE_BATCH), got = [], notes = [];
    var p = app.palace();
    list.reduce(function (chain, batch, i) {
      return chain.then(function () {
        if (st.stop) { throw stopError(); }
        pg.set('Part ' + (i + 1) + ' of ' + list.length + '…');
        var inp = AI.imagesInput(p, { entries: batch, style: opt.style, styleText: opt.styleText, alternatives: opt.alternatives, instruction: opt.instruction, interests: opt.interests });
        return call(AI.TASKS.images, inp.text, 'the items').then(function (text) {
          var r = AI.parseImages(text, inp.map);
          if (r.error) { notes.push('Part ' + (i + 1) + ': ' + r.error); return; }
          r.notes.forEach(function (n) { notes.push(n); });
          got = got.concat(r.images);
        }, function (e) { if (e && e.cancelled) { throw e; } notes.push('Part ' + (i + 1) + ' failed: ' + msgOf(e)); });
      });
    }, Promise.resolve()).then(function () {
      pg.close();
      if (!got.length) { app.toast(notes.length ? notes[0] : 'No pictures came back.', 'warning'); return; }
      previewImages(app, entries, got, notes);
    }, function (e) {
      pg.close();
      if (e && e.cancelled) { app.toast(got.length ? 'Stopped. Nothing was changed.' : 'Stopped.'); return; }
      app.toast('The pictures could not be written: ' + msgOf(e), 'warning');
    });
  }
  function previewImages(app, entries, images, notes) {
    var byId = {};
    entries.forEach(function (e) { byId[e.item.id] = e; });
    var rows = [], boxes = {}, picks = {};
    images.forEach(function (im) {
      var e = byId[im.itemId];
      if (!e) { return; }
      var had = !!(e.item.image || '').trim();
      var box = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Use this picture for ' + (e.item.text || e.item.detail) });
      boxes[im.itemId] = box;
      var all = [im.image].concat(im.alternatives || []);
      var shown = h('div', { class: 'pal-aipic', text: im.image });
      var kids = [h('label', { class: 'pal-row' }, [box, h('b', { text: e.item.text || e.item.detail })]),
        h('div', { class: 'pal-muted', text: e.station.name + (had ? ' · now: ' + e.item.image : ' · no picture yet') }), shown];
      if (all.length > 1) {
        var sel = select(all.map(function (t, k) { return [String(k), (k === 0 ? 'Picture 1' : 'Picture ' + (k + 1))]; }), '0');
        sel.addEventListener('change', function () { picks[im.itemId] = Number(sel.value) || 0; shown.textContent = all[picks[im.itemId]]; });
        kids.push(sel);
      }
      rows.push(h('div', { class: 'pal-aiitem' }, kids));
    });
    if (notes.length) { rows.push(h('ul', { class: 'pal-imp-notes' }, notes.map(function (n) { return h('li', { text: n }); }))); }
    D.dialog({
      title: 'Your pictures', body: h('div', {}, rows), size: 'lg',
      actions: [
        { label: 'Discard', value: null },
        { label: 'Use the ticked pictures', variant: 'primary', value: 'use', onClick: function () {
          var only = images.filter(function (im) { return boxes[im.itemId] && boxes[im.itemId].checked; }).map(function (im) { return im.itemId; });
          if (!only.length) { app.toast('Nothing is ticked.'); return false; }
          var cur = app.palace();
          if (!cur) { return true; }
          var r = AI.applyImages(cur, images, { only: only, pick: picks });
          if (r.changed) {
            app.replace(r.palace, { label: 'Pictures written with AI', source: 'ai' });
            app.toast('Wrote ' + plural(r.changed, 'picture') + '. The old version is kept under Build \u2192 Versions.', 'success');
          } else { app.toast('Nothing changed.'); }
          return true;
        } }
      ]
    });
  }

  // ── ask the coach ────────────────────────────────────────────────────────────────────────────────
  var QUESTIONS = ['What are the three most useful things to improve?', 'Which stations will I forget first, and why?', 'Suggest a stronger picture for my weakest station.', 'How should I review this palace this week?'];
  function openAsk(app, o) {
    o = o || {};
    if (!usable(app)) { return; }
    var p = app.palace();
    if (!p) { app.toast('Open a palace first.', 'warning'); return; }
    var q = h('textarea', { class: 'sne-input', rows: 3, placeholder: 'Ask about your palace…' });
    q.value = o.question || '';
    var out = h('div', { class: 'pal-aianswer', 'aria-live': 'polite' });
    var run = function () {
      var question = q.value.trim() || QUESTIONS[0];
      var cur = app.palace() || p;
      D.clear(out);
      out.appendChild(h('p', { class: 'pal-muted', text: 'Thinking…' }));
      var inp = AI.askInput(cur, { question: question, now: app.now() });
      call(AI.TASKS.ask, inp.text, 'your palace').then(function (text) {
        D.clear(out);
        if (root.SNEAI.renderMarkdown) { root.SNEAI.renderMarkdown(String(text), out); } else { out.appendChild(h('p', { text: String(text) })); }
      }, function (e) { D.clear(out); if (!(e && e.cancelled)) { out.appendChild(h('p', { class: 'pal-muted', text: 'No answer: ' + msgOf(e) })); } });
    };
    var chips = h('div', { class: 'pal-row' }, QUESTIONS.map(function (t) { return D.btn(t, { size: 'sm', onClick: function () { q.value = t; run(); } }); }));
    D.dialog({
      title: '✨ Ask the coach', size: 'lg', body: h('div', { class: 'pal-aiform' }, [chips, fld('Your question', q), out]),
      actions: [{ label: 'Close', value: null }, { label: 'Ask', variant: 'primary', value: 'ask', onClick: function () { run(); return false; } }]
    });
  }

  // ── explain one station (from the walk) ──────────────────────────────────────────────────────────
  function explainQuestion(ref, angle) {
    return 'Explain station [' + ref + '] to help me remember it while I walk the route. In a few short lines: ' +
      '1) how its picture connects to the fact it stands for, one link at a time, citing the items as [I#]; ' +
      '2) a vivid sense detail (sound, smell, movement) to add; 3) one cue that links it to the station before and after it. ' +
      'Use only what is in the palace.' + (angle ? ' This time ' + angle + '.' : '');
  }
  /** ✨ Explain: a short AI note about ONE station, to read during a walk. o: {stationId, onClose}. */
  function openExplain(app, o) {
    o = o || {};
    if (!usable(app)) { if (o.onClose) { o.onClose(); } return; }
    var p = app.palace();
    var hit = p ? C.route(p).filter(function (r) { return r.station.id === o.stationId; })[0] : null;
    if (!hit) { app.toast('That station is not in this palace any more.', 'warning'); if (o.onClose) { o.onClose(); } return; }
    var out = h('div', { class: 'pal-aianswer', 'aria-live': 'polite' });
    var angles = ['explain it in a simpler way', 'make the picture funnier and more absurd', 'focus on the sounds and feelings'], n = 0, token = 0;
    var run = function (angle) {
      var mine = ++token;
      var cur = app.palace() || p;
      D.clear(out);
      out.appendChild(h('p', { class: 'pal-muted', text: 'Thinking…' }));
      var inp = AI.askInput(cur, { question: explainQuestion('S' + hit.index, angle), now: app.now() });
      call(AI.TASKS.ask, inp.text, 'your palace').then(function (text) {
        if (mine !== token) { return; }
        D.clear(out);
        if (root.SNEAI.renderMarkdown) { root.SNEAI.renderMarkdown(String(text), out); } else { out.appendChild(h('p', { text: String(text) })); }
      }, function (e) { if (mine !== token) { return; } D.clear(out); if (!(e && e.cancelled)) { out.appendChild(h('p', { class: 'pal-muted', text: 'No answer: ' + msgOf(e) })); } });
    };
    var d = D.dialog({
      title: '✨ ' + (hit.station.name || 'Station'), size: 'lg', body: h('div', { class: 'pal-aiform' }, [out]),
      actions: [{ label: 'Close', value: null }, { label: 'Explain it differently', value: 'again', onClick: function () { run(angles[n++ % angles.length]); return false; } }]
    });
    if (d && d.result && d.result.then) { d.result.then(function () { token++; if (o.onClose) { o.onClose(); } }); } else if (o.onClose) { o.onClose(); }
    run('');
  }

  var api = { openBuild: openBuild, openImages: openImages, openAsk: openAsk, openExplain: openExplain, explainQuestion: explainQuestion, QUESTIONS: QUESTIONS };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceAI = api;
}(typeof self !== 'undefined' ? self : this));
