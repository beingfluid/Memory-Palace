/**
 * ✏️ Whiteboard — 📝 Script view (window.WhiteboardScriptView; pure parts also module.exports for the tests).
 *
 * The whole video as one editable document: a heading per scene, its narration as a paragraph you edit in place
 * (written back to the scene; one undo step per burst of typing — WhiteboardApp.commit with a key), an indented
 * "Visuals:" list (template, cast, metaphor, what is on the board), live word count and spoken length per scene and
 * for the video against the target length (150 words per minute). Scenes can be added, removed and moved; every
 * scene has a ✨ menu (rewrite, shorter, punchier, simpler, metaphor ideas) and the toolbar has whole-script ✨
 * actions (make it shorter to N s, punchier, simpler words, more examples, change tone, translate, fix the arc,
 * suggest a cast). Every ✨ answer is a list of JSON patches (WhiteboardAI.parseRewrite) shown as a side-by-side diff
 * (SNEAI.sideBySide when loaded) before ✓ Apply — one undo step. Also decorates the ✨ Make a video storyboard review
 * (pacing against the length, ✨ Fit to length, the cast, beat / metaphor per card). No innerHTML; text never cut.
 */
(function (root) {
  'use strict';

  function str(x) { return x == null ? '' : String(x); }
  function AIx() { return root.WhiteboardAI || null; }
  var WPS = 150 / 60, MIN_SEC = 5, MAX_SEC = 12;
  function words(t) { var A = AIx(); return A && A.wordCount ? A.wordCount(t) : str(t).split(/\s+/).filter(Boolean).length; }
  function secs(t) { return words(t) / WPS; }
  function fmtSec(s) { s = Math.round(Number(s) || 0); return s >= 60 ? Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) + ' min' : s + ' s'; }
  var BEAT_LABEL = { hook: '🪝 Hook', problem: '⚠ Problem', explanation: '💡 Explanation', example: '🔎 Example', takeaway: '✅ Takeaway', cta: '👉 Call to action' };

  /** an element in a few words for the Visuals list */
  function elLabel(e) {
    var A = AIx();
    if (A && A.elementLabel && e.kind !== 'svg') { return A.elementLabel(e); }
    if (e.kind === 'svg') { return 'drawing' + (e.name ? ' (' + e.name + ')' : ''); }
    return e.kind;
  }
  /**
   * the document model: {scenes:[{id, n, title, narration, words, sec, flag (short|long|''), beat, metaphor, template,
   * cast:[label], visuals:[label]}], total, target, delta, ok}
   */
  function model(project, story, targetSec) {
    var A = AIx(), st = A && A.storyOf ? A.storyOf(project, story) : (story || { cast: [], scenes: {} });
    var cast = {}; (st.cast || []).forEach(function (c) { cast[c.role] = c; });
    var target = Number(targetSec) || Number(st.target) || 0, total = 0;
    var scenes = (project && project.scenes || []).map(function (s, i) {
      var n = (st.scenes || {})[s.id] || {}, w = words(s.narration), sec = Math.round(w / WPS * 10) / 10;
      total += sec;
      var castLabels = Object.keys(n.roles || {}).map(function (r) { var c = cast[r]; return c ? (c.name || r) + ' (' + r + (c.character && c.character !== r ? ' · ' + c.character : '') + ')' : r; });
      var vis = [];
      if (n.template && n.template !== 'free') { vis.push('Template: ' + n.template); }
      if (castLabels.length) { vis.push('Cast: ' + castLabels.join(', ')); }
      if (n.metaphor) { vis.push('Metaphor: ' + n.metaphor); }
      var roleOf = {};
      Object.keys(n.roles || {}).forEach(function (r) { (n.roles[r] || []).forEach(function (id) { roleOf[id] = r; }); });
      (s.elements || []).slice().sort(function (a, b) { return (a.z || 0) - (b.z || 0); }).forEach(function (e) {
        var r = roleOf[e.id], c = r && cast[r];
        vis.push((r ? '🎭 ' + ((c && c.name) || r) + ' (' + r + ')' : elLabel(e)) + (e.cue ? ' — on "' + e.cue + '"' : ''));
      });
      return { id: s.id, n: i + 1, title: s.title || '', narration: s.narration || '', words: w, sec: sec, flag: !w ? 'empty' : sec < MIN_SEC ? 'short' : sec > MAX_SEC ? 'long' : '',
        beat: n.beat || '', metaphor: n.metaphor || '', template: n.template || '', cast: castLabels, visuals: vis };
    });
    total = Math.round(total * 10) / 10;
    var delta = target ? (total - target) / target : 0;
    return { scenes: scenes, total: total, target: target, delta: delta, ok: !target || Math.abs(delta) <= 0.1, cast: st.cast || [] };
  }
  /**
   * one edit of the script view on a project draft (title / narration of a scene); a narration edit updates the scene's
   * minimum length and drops cues whose word is no longer said (those elements are timed automatically). false = nothing changed.
   */
  function applyEdit(d, id, field, value) {
    if (field !== 'title' && field !== 'narration') { return false; }
    var s = (d.scenes || []).filter(function (x) { return x.id === id; })[0];
    if (!s || s[field] === value) { return false; }
    s[field] = value;
    if (field === 'narration') {
      var est = root && root.SNEWhiteboard && root.SNEWhiteboard.estimateNarrationMs;
      s.minMs = Math.max(4000, (typeof est === 'function' ? est(value, (d.voice && d.voice.rate) || 1) : Math.round(secs(value) * 1000)) + 600);
      (s.elements || []).forEach(function (e) {
        if (e.cue && str(value).toLowerCase().indexOf(str(e.cue).toLowerCase()) < 0) { e.cue = ''; e.startMs = null; }
      });
    }
    return true;
  }
  /** a scene list with one scene moved from → to (a new array) */
  function moveIn(list, from, to) {
    var a = list.slice();
    if (from < 0 || from >= a.length || to < 0 || to >= a.length || from === to) { return a; }
    var x = a.splice(from, 1)[0]; a.splice(to, 0, x); return a;
  }
  /** whole-script instructions of the toolbar (the text the AI gets) */
  var ACTIONS = {
    shorter: function (o) { return 'Make it shorter: about ' + o.seconds + ' seconds in all (about ' + Math.round(o.seconds * WPS) + ' spoken words), keep every key idea, the hook and the closing line. Join or remove scenes only when a scene would get under 5 seconds.'; },
    longer: function (o) { return 'Make it longer: about ' + o.seconds + ' seconds in all (about ' + Math.round(o.seconds * WPS) + ' spoken words) with more concrete detail, no filler.'; },
    punchier: function () { return 'Make it punchier: shorter sentences, strong verbs, a sharper hook and closing line, no filler words; keep the length about the same.'; },
    simpler: function () { return 'Use simpler words: everyday language a 12-year-old understands, explain or replace jargon, short sentences; keep the meaning and the length.'; },
    examples: function () { return 'Add more concrete examples: a real situation, a person, a number from the video; turn abstract statements into something you can picture; keep the total length within +15 %.'; },
    tone: function (o) { return 'Change the tone to ' + o.tone + ': keep the facts, the structure and the length.'; },
    arc: function (o) { return 'Fix the story arc for the goal (' + o.arc + '): the first scene hooks, then the problem, the explanation, a concrete example and a takeaway or call to action; insert, move or remove scenes when the arc needs it, set each scene\'s beat.'; },
    scene: function (o) { return o.how; }
  };
  var TONES = [['friendly', 'friendly and warm'], ['formal', 'formal and professional'], ['energetic', 'energetic and upbeat'], ['calm', 'calm and reassuring']];

  var pure = { model: model, moveIn: moveIn, applyEdit: applyEdit, ACTIONS: ACTIONS, TONES: TONES, fmtSec: fmtSec, BEAT_LABEL: BEAT_LABEL };
  if (typeof module !== 'undefined' && module.exports) { module.exports = pure; }
  if (typeof document === 'undefined') { if (root) { root.WhiteboardScriptView = pure; } return; }

  // ═════════════ page ═════════════
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) { return; }
      if (k === 'text') { n.textContent = str(v); } else if (k === 'class') { n.className = v; } else if (k.indexOf('on') === 0 && typeof v === 'function') { n.addEventListener(k.slice(2), v); } else if (k === 'value') { n.value = v; } else { n.setAttribute(k, v === true ? '' : str(v)); }
    });
    (kids || []).forEach(function (c) { if (c != null) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); } });
    return n;
  }
  function clear(n) { while (n && n.firstChild) { n.removeChild(n.firstChild); } }
  function App() { return root.WhiteboardApp || null; }
  function btn(text, fn, o) {
    o = o || {};
    return el('button', { type: 'button', class: 'sne-btn sne-btn--' + (o.variant || 'secondary') + ' sne-btn--sm' + (o.cls ? ' ' + o.cls : ''), title: o.title, 'aria-label': o.label, disabled: o.disabled, onclick: fn, text: text });
  }
  var seq = 0;
  function uid(p) { seq++; return (p || 's') + Date.now().toString(36) + seq.toString(36) + Math.floor(Math.random() * 1e6).toString(36); }
  var V = { dlg: null, target: 0, timers: {}, busy: false, story: null };

  function storyNow() {
    var A = AIx(), p = App() && App().project();
    return A && p ? A.storyOf(p, V.story || null) : { cast: [], scenes: {}, target: 0 };
  }
  function saveStory(st) {
    var A = AIx(), p = App() && App().project();
    V.story = st;
    if (A && A.rememberStory && p) { A.rememberStory(p.id, st); }
  }
  function ensureDialog() {
    if (V.dlg && V.dlg.isConnected) { return V.dlg; }
    var d = el('dialog', { id: 'wb-script-dlg', class: 'wb-dialog wb-sv', 'aria-labelledby': 'wb-sv-title' });
    d.appendChild(el('div', { class: 'wb-sv-wrap' }));
    d.addEventListener('keydown', function (ev) {
      var t = ev.target, typing = t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
      if ((ev.ctrlKey || ev.metaKey) && /^[zZyY]$/.test(ev.key) && !typing) { setTimeout(render, 30); }
    });
    d.addEventListener('close', function () { flushAll(); closeMenu(); });
    // Esc closes an open suggestion / menu first, the script view only after that
    d.addEventListener('cancel', function (ev) {
      var pv = d.querySelector('#wb-sv-preview');
      if (d.querySelector('.wb-sv-menu')) { ev.preventDefault(); closeMenu(); return; }
      if (pv && !pv.hidden) { ev.preventDefault(); hidePreview(); }
    });
    document.body.appendChild(d);
    V.dlg = d;
    return d;
  }
  function open() {
    if (!App() || !App().project) { return; }
    V.story = null;
    var st = storyNow();
    V.target = Number(st.target) || V.target || 60;
    var d = ensureDialog();
    render();
    if (!d.open) { try { d.showModal(); } catch (e) { d.setAttribute('open', ''); } }
  }
  function close() { if (V.dlg && V.dlg.open) { try { V.dlg.close(); } catch (e) { V.dlg.removeAttribute('open'); } } }

  // ── editing (one undo step per burst: commit key per scene / field, merged by the app within 1.2 s) ──
  function setField(id, field, value) {
    var key = 'script-' + field + ':' + id;
    clearTimeout(V.timers[key]);
    V.timers[key] = setTimeout(function () { delete V.timers[key]; commitField(id, field, value); }, 250);
  }
  function commitField(id, field, value) {
    App().commit(function (d) { return applyEdit(d, id, field, value); }, { key: 'script-' + field + ':' + id, keepInspector: true });
  }
  function flushAll() {
    Object.keys(V.timers).forEach(function (k) { clearTimeout(V.timers[k]); delete V.timers[k]; });
    var root0 = V.dlg; if (!root0) { return; }
    Array.prototype.forEach.call(root0.querySelectorAll('[data-sv-field]'), function (inp) {
      var id = inp.getAttribute('data-sv-id'), f = inp.getAttribute('data-sv-field');
      var s = App().project().scenes.filter(function (x) { return x.id === id; })[0];
      if (s && s[f] !== inp.value) { commitField(id, f, inp.value); }
    });
  }
  function addScene(afterIndex) {
    flushAll();
    var id = uid('s');
    App().commit(function (d) { d.scenes.splice(afterIndex + 1, 0, { id: id, title: 'New scene', narration: '', transition: 'wipe', holdMs: 1200, elements: [] }); });
    render();
    var t = V.dlg.querySelector('[data-sv-id="' + id + '"][data-sv-field="narration"]'); if (t) { t.focus(); }
  }
  function removeScene(id) {
    flushAll();
    if (App().project().scenes.length <= 1) { return; }
    App().commit(function (d) { d.scenes = d.scenes.filter(function (s) { return s.id !== id; }); });
    render();
  }
  function moveScene(i, j) {
    flushAll();
    App().commit(function (d) { d.scenes = moveIn(d.scenes, i, j); });
    render();
  }

  // ── rendering ──
  function meterClass(m) { return !m.target ? '' : m.ok ? 'is-ok' : Math.abs(m.delta) <= 0.25 ? 'is-warn' : 'is-bad'; }
  function totalText(m) {
    if (!m.target) { return fmtSec(m.total) + ' of narration'; }
    var pct = Math.round(m.delta * 100);
    return fmtSec(m.total) + ' of narration for a ' + fmtSec(m.target) + ' video · ' + (m.ok ? 'on target ✓' : (pct > 0 ? pct + ' % too long' : -pct + ' % too short'));
  }
  function render() {
    var d = ensureDialog(), wrap = d.querySelector('.wb-sv-wrap'), p = App().project();
    var st = storyNow(), m = model(p, st, V.target);
    var keepScroll = wrap.querySelector('.wb-sv-doc') ? wrap.querySelector('.wb-sv-doc').scrollTop : 0;
    var focusSel = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-sv-field') ?
      '[data-sv-id="' + document.activeElement.getAttribute('data-sv-id') + '"][data-sv-field="' + document.activeElement.getAttribute('data-sv-field') + '"]' : '';
    clear(wrap);
    // header
    var tsel = el('select', { class: 'sne-input wb-sv-target', 'aria-label': 'Target length' });
    [30, 45, 60, 90, 120, 180, 300].concat(V.target && [30, 45, 60, 90, 120, 180, 300].indexOf(V.target) < 0 ? [V.target] : []).sort(function (a, b) { return a - b; }).forEach(function (s) {
      var o = el('option', { value: String(s), text: fmtSec(s) }); if (s === V.target) { o.selected = true; } tsel.appendChild(o);
    });
    tsel.addEventListener('change', function () { V.target = Number(tsel.value); var s2 = storyNow(); s2.target = V.target; saveStory(s2); render(); });
    var meter = el('div', { class: 'wb-sv-meter ' + meterClass(m), role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(m.target || m.total || 1)), 'aria-valuenow': String(Math.round(m.total)), 'aria-label': 'Spoken length' }, [
      el('span', { class: 'wb-sv-meter-bar', style: 'width:' + Math.min(100, m.target ? m.total / m.target / 1.3 * 100 : 100) + '%' }),
      el('span', { class: 'wb-sv-meter-mark', style: 'left:' + (100 / 1.3) + '%', 'aria-hidden': 'true' })
    ]);
    wrap.appendChild(el('div', { class: 'wb-dialog-head wb-sv-head' }, [
      el('h2', { id: 'wb-sv-title', class: 'wb-dialog-title', text: '📝 Script — ' + (p.title || 'Whiteboard video') }),
      el('div', { class: 'wb-sv-head-right' }, [el('label', { class: 'wb-sv-tl' }, ['Target ', tsel]), btn('✕', close, { variant: 'ghost', label: 'Close the script view', title: 'Close (Esc)' })])
    ]));
    wrap.appendChild(el('div', { class: 'wb-sv-summary' }, [meter, el('span', { class: 'wb-sv-total', 'aria-live': 'polite', text: totalText(m) + ' · ' + m.scenes.length + ' scene' + (m.scenes.length === 1 ? '' : 's') })]));
    // cast
    var castRow = el('div', { class: 'wb-sv-cast', 'aria-label': 'Cast' }, [el('span', { class: 'wb-sv-cast-label', text: '🎭 Cast' })]);
    if (m.cast.length) {
      m.cast.forEach(function (c) { castRow.appendChild(el('span', { class: 'wb-sv-chip', title: c.role + (c.character ? ' · ' + c.character : '') + (c.expression ? ' · ' + c.expression : '') }, [el('span', { class: 'wb-sv-swatch', style: 'background:' + (c.color || 'var(--sne-accent)'), 'aria-hidden': 'true' }), (c.name || c.role) + ' · ' + c.role])); });
    } else { castRow.appendChild(el('span', { class: 'wb-hint', text: 'No cast yet' })); }
    castRow.appendChild(btn('✨ Suggest a cast', aiCast, { variant: 'ghost', title: 'The people the story follows (kept with this video; used by new scenes and ✨ Make a video)' }));
    wrap.appendChild(castRow);
    // toolbar: whole-script actions
    var tb = el('div', { class: 'wb-sv-tools', role: 'toolbar', 'aria-label': 'Whole script' }, [
      btn('✨ Make it shorter…', function () { askSeconds('shorter'); }, { title: 'Fit the whole narration to fewer seconds' }),
      btn('✨ Make it punchier', function () { aiWhole(ACTIONS.punchier({}), 'Punchier'); }),
      btn('✨ Simpler words', function () { aiWhole(ACTIONS.simpler({}), 'Simpler words'); }),
      btn('✨ More examples', function () { aiWhole(ACTIONS.examples({}), 'More examples'); }),
      btn('✨ Change tone ▾', function (ev) { menu(ev.currentTarget, TONES.map(function (t) { return [t[0].charAt(0).toUpperCase() + t[0].slice(1), function () { aiWhole(ACTIONS.tone({ tone: t[1] }), 'Tone: ' + t[0]); }]; })); }, { title: 'Friendly, formal, energetic or calm' }),
      btn('✨ Translate…', aiTranslate, { title: 'Every narration, title and board text; the cues move to the matching words' }),
      btn('✨ Fix the arc', function () { var A = AIx(); aiWhole(ACTIONS.arc({ arc: A ? A.arcText(V.goal) : 'hook → problem → explanation → example → takeaway' }), 'Fix the arc'); }, { title: 'Hook → problem → explanation → example → takeaway / call to action' })
    ]);
    wrap.appendChild(tb);
    // document
    var doc = el('div', { class: 'wb-sv-doc', role: 'list', 'aria-label': 'Script' });
    m.scenes.forEach(function (s, i) { doc.appendChild(sceneBlock(s, i, m.scenes.length)); });
    doc.appendChild(el('div', { class: 'wb-sv-add-end' }, [btn('＋ Add a scene at the end', function () { addScene(m.scenes.length - 1); }, { variant: 'ghost' })]));
    wrap.appendChild(doc);
    wrap.appendChild(el('div', { id: 'wb-sv-preview', class: 'wb-sv-preview', hidden: true }));
    doc.scrollTop = keepScroll;
    if (focusSel) { var f = wrap.querySelector(focusSel); if (f) { f.focus(); } }
  }
  function badge(s) {
    var t = s.words + ' word' + (s.words === 1 ? '' : 's') + ' · ' + fmtSec(s.sec);
    return el('span', { class: 'wb-sv-badge' + (s.flag ? ' is-' + s.flag : ''), 'data-sv-badge': s.id,
      title: s.flag === 'short' ? 'Under 5 s — join it with a neighbour or say more' : s.flag === 'long' ? 'Over 12 s — split it or say less' : s.flag === 'empty' ? 'No narration yet' : '5-12 s: good', text: t });
  }
  function sceneBlock(s, i, n) {
    var title = el('input', { class: 'sne-input wb-sv-title-in', type: 'text', value: s.title, 'aria-label': 'Title of scene ' + s.n, 'data-sv-id': s.id, 'data-sv-field': 'title' });
    title.addEventListener('input', function () { setField(s.id, 'title', title.value); });
    var nar = el('textarea', { class: 'sne-input wb-sv-nar', rows: '2', 'aria-label': 'Narration of scene ' + s.n, 'data-sv-id': s.id, 'data-sv-field': 'narration', placeholder: 'What the voice says in this scene' });
    nar.value = s.narration;
    var b = badge(s);
    function grow() { nar.style.height = 'auto'; nar.style.height = (nar.scrollHeight + 2) + 'px'; }
    nar.addEventListener('input', function () {
      grow();
      var w = words(nar.value), sec = Math.round(w / WPS * 10) / 10, fresh = badge({ id: s.id, words: w, sec: sec, flag: !w ? 'empty' : sec < MIN_SEC ? 'short' : sec > MAX_SEC ? 'long' : '' });
      b.replaceWith(fresh); b = fresh;
      liveTotal();
      setField(s.id, 'narration', nar.value);
    });
    setTimeout(grow, 0);
    var vis = el('ul', { class: 'wb-sv-visuals', 'aria-label': 'Visuals of scene ' + s.n });
    (s.visuals.length ? s.visuals : ['Nothing on the board yet']).forEach(function (v) { vis.appendChild(el('li', { text: v })); });
    var head = el('div', { class: 'wb-sv-scene-head' }, [
      el('span', { class: 'wb-sv-n', text: String(s.n) }), title,
      s.beat ? el('span', { class: 'wb-sv-beat', text: BEAT_LABEL[s.beat] || s.beat }) : null, b,
      el('span', { class: 'wb-sv-scene-tools' }, [
        btn('✨ ▾', function (ev) { sceneMenu(ev.currentTarget, s); }, { variant: 'ghost', label: '✨ AI for scene ' + s.n, title: '✨ Rewrite, shorter, punchier, simpler, metaphor ideas' }),
        btn('↑', function () { moveScene(i, i - 1); }, { variant: 'ghost', label: 'Move scene ' + s.n + ' up', disabled: i === 0 }),
        btn('↓', function () { moveScene(i, i + 1); }, { variant: 'ghost', label: 'Move scene ' + s.n + ' down', disabled: i === n - 1 }),
        btn('＋', function () { addScene(i); }, { variant: 'ghost', label: 'Add a scene after scene ' + s.n, title: 'Add a scene after this one' }),
        btn('🗑', function () { removeScene(s.id); }, { variant: 'ghost', label: 'Delete scene ' + s.n, disabled: n <= 1 })
      ])
    ]);
    return el('section', { class: 'wb-sv-scene', role: 'listitem', 'data-sv-scene': s.id }, [head, nar, el('div', { class: 'wb-sv-vis-label', text: 'Visuals:' }), vis]);
  }
  function liveTotal() {
    var d = V.dlg; if (!d) { return; }
    var total = 0;
    Array.prototype.forEach.call(d.querySelectorAll('[data-sv-field="narration"]'), function (t) { total += secs(t.value); });
    total = Math.round(total * 10) / 10;
    var m = { total: total, target: V.target, delta: V.target ? (total - V.target) / V.target : 0 };
    m.ok = !m.target || Math.abs(m.delta) <= 0.1;
    var span = d.querySelector('.wb-sv-total'), n = d.querySelectorAll('.wb-sv-scene').length;
    if (span) { span.textContent = totalText(m) + ' · ' + n + ' scene' + (n === 1 ? '' : 's'); }
    var meter = d.querySelector('.wb-sv-meter');
    if (meter) { meter.className = 'wb-sv-meter ' + meterClass(m); meter.setAttribute('aria-valuenow', String(Math.round(total))); var bar = meter.querySelector('.wb-sv-meter-bar'); if (bar) { bar.style.width = Math.min(100, m.target ? total / m.target / 1.3 * 100 : 100) + '%'; } }
  }

  // ── menus inside the dialog (a page menu would sit behind the modal) ──
  function closeMenu() { var o = V.dlg && V.dlg.querySelector('.wb-sv-menu'); if (o) { o.remove(); } }
  function menu(anchor, items) {
    closeMenu();
    var mm = el('div', { class: 'wb-menu sne-menu wb-sv-menu', role: 'menu' });
    items.forEach(function (it) {
      if (!it) { mm.appendChild(el('hr')); return; }
      mm.appendChild(el('button', { type: 'button', role: 'menuitem', class: 'wb-menu-item', onclick: function () { mm.remove(); it[1](); } }, [el('span', { text: it[0] })]));
    });
    V.dlg.appendChild(mm);
    var r = anchor.getBoundingClientRect();
    mm.style.left = Math.round(Math.max(4, Math.min(r.left, innerWidth - (mm.offsetWidth || 240) - 6))) + 'px';
    mm.style.top = Math.round(Math.max(4, Math.min(r.bottom + 4, innerHeight - (mm.offsetHeight || 260) - 6))) + 'px';
    var first = mm.querySelector('button'); if (first) { first.focus(); }
    mm.addEventListener('keydown', function (ev) {
      var bs = Array.prototype.slice.call(mm.querySelectorAll('button')), k = bs.indexOf(document.activeElement);
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); mm.remove(); anchor.focus(); }
      if (ev.key === 'ArrowDown') { ev.preventDefault(); bs[(k + 1) % bs.length].focus(); }
      if (ev.key === 'ArrowUp') { ev.preventDefault(); bs[(k - 1 + bs.length) % bs.length].focus(); }
    });
    setTimeout(function () { V.dlg.addEventListener('pointerdown', function off(ev) { if (!mm.contains(ev.target)) { mm.remove(); V.dlg.removeEventListener('pointerdown', off); } }); }, 0);
  }
  function sceneMenu(anchor, s) {
    menu(anchor, [
      ['✨ Rewrite…', function () { ask('✨ Rewrite scene ' + s.n, 'How? (e.g. "start with a question", "mention the SLA", "warmer")', 'clearer and easier to follow').then(function (how) { if (how) { aiScene(s, how, 'Rewrite'); } }); }],
      ['✨ Shorter', function () { aiScene(s, 'Shorter: 5-8 seconds (13-20 spoken words), keep the key idea.', 'Shorter'); }],
      ['✨ Punchier', function () { aiScene(s, ACTIONS.punchier({}), 'Punchier'); }],
      ['✨ Simpler words', function () { aiScene(s, ACTIONS.simpler({}), 'Simpler words'); }],
      ['✨ Add an example', function () { aiScene(s, 'Add one concrete example (a person, a ticket, a number from the video) and stay within 12 seconds.', 'Example'); }],
      null,
      ['💡 Metaphor ideas', function () { aiMetaphor(s); }],
      ['🎯 Show this scene on the board', function () { close(); App().selectScene(s.id, true); }]
    ]);
  }

  // ── ✨ actions → patches → preview → apply (one undo step) ──
  function ask(title, text, value) {
    var D = root.SNEDialog;
    var p = D && D.prompt ? D.prompt({ title: title, text: text, input: 'text', value: value || '' }) : Promise.resolve(root.prompt(text, value || ''));
    return Promise.resolve(p).then(function (v) { return v == null || v === false ? '' : str(v).trim(); });
  }
  function askSeconds(kind) {
    var m = model(App().project(), storyNow(), V.target), def = V.target && m.total > V.target * 1.1 ? V.target : Math.max(15, Math.round(m.total * 0.75 / 5) * 5);
    ask('✨ Make it shorter', 'To how many seconds? (now about ' + Math.round(m.total) + ' s of narration)', String(def)).then(function (v) {
      var n = Math.round(Number(v));
      if (!n || n < 5) { return; }
      aiWhole(ACTIONS[kind]({ seconds: n }), 'Shorter: ' + n + ' s', { targetSec: n });
    });
  }
  function busy(text) {
    var box = V.dlg.querySelector('#wb-sv-preview');
    clear(box); box.hidden = false;
    box.appendChild(el('div', { class: 'wb-sv-pv-card' }, [el('p', { class: 'wb-hint', role: 'status', text: text }), el('progress', { class: 'wb-progress' })]));
    V.busy = true;
    return box;
  }
  function failed(e) {
    V.busy = false;
    if (e && e.cancelled) { hidePreview(); return; }
    var box = V.dlg.querySelector('#wb-sv-preview');
    clear(box); box.hidden = false;
    box.appendChild(el('div', { class: 'wb-sv-pv-card' }, [el('p', { class: 'wb-err', role: 'alert', text: (e && e.message) || String(e) }), el('div', { class: 'wb-dialog-actions' }, [btn('Close', hidePreview, { variant: 'ghost' })])]));
  }
  function hidePreview() { var box = V.dlg && V.dlg.querySelector('#wb-sv-preview'); if (box) { clear(box); box.hidden = true; } V.busy = false; }
  function opts(extra) { return Object.assign({ story: storyNow(), targetSec: V.target, goal: V.goal, language: '' }, extra || {}); }
  function aiWhole(instruction, label, extra) {
    var A = AIx(); if (!A || V.busy) { return; }
    flushAll();
    busy('✨ ' + label + '… asking your AI provider');
    A.rewriteScript(App().project(), instruction, opts(extra)).then(function (r) { showPatch(label, r); }, failed);
  }
  function aiScene(s, instruction, label) {
    var A = AIx(); if (!A || V.busy) { return; }
    flushAll();
    busy('✨ ' + label + ' — scene ' + s.n + '…');
    A.rewriteScript(App().project(), instruction, opts({ scope: s.id })).then(function (r) { showPatch(label + ' — scene ' + s.n, r); }, failed);
  }
  function aiTranslate() {
    var A = AIx(); if (!A || V.busy) { return; }
    ask('✨ Translate the video', 'Into which language? Narration, titles and board texts are translated; the cues move to the matching words.', 'German').then(function (lang) {
      if (!lang) { return; }
      flushAll();
      busy('✨ Translating into ' + lang + '…');
      var p = App().project();
      A.translate(p, lang).then(function (t) {
        var patches = Object.keys(t.scenes).map(function (id) {
          var x = t.scenes[id];
          return { op: 'set', id: id, title: x.title, narration: x.narration, cues: Object.keys(x.cues).map(function (k) { return { id: k, word: x.cues[k] }; }), texts: Object.keys(x.texts).map(function (k) { return { id: k, text: x.texts[k] }; }) };
        });
        if (!patches.length) { throw new Error('The answer had no usable scenes.'); }
        var r = A.applyNarrationPatches(p, patches, { story: storyNow() });
        if (t.title) { r.project.title = t.title; }
        showPatch('Translate into ' + lang, Object.assign({ summary: 'Translated into ' + lang + ' (set the voice language under Project before 🔊 Prepare voice-over).', patches: patches }, r));
      }).catch(failed);
    });
  }
  function aiCast() {
    var A = AIx(); if (!A || V.busy) { return; }
    var p = App().project();
    busy('✨ Casting the people of the story…');
    A.suggestCast(p.title + '\n\n' + A.scriptText(p), { project: p, goal: V.goal }).then(function (cast) {
      V.busy = false;
      var box = V.dlg.querySelector('#wb-sv-preview'); clear(box); box.hidden = false;
      var list = el('ul', { class: 'wb-review-list' });
      cast.forEach(function (c) { list.appendChild(el('li', { text: (c.name || c.role) + ' — ' + c.role + ' · ' + (c.character || 'no library character') + ' · ' + c.expression })); });
      box.appendChild(el('div', { class: 'wb-sv-pv-card' }, [el('h3', { class: 'wb-sv-pv-title', text: '🎭 Suggested cast' }), list,
        el('p', { class: 'wb-hint', text: 'Kept with this video: the script view shows it, new scenes and ✨ Make a video use the same people.' }),
        el('div', { class: 'wb-dialog-actions' }, [btn('Cancel', hidePreview, { variant: 'ghost' }), btn('✓ Use this cast', function () { var st = storyNow(); st.cast = cast; saveStory(st); hidePreview(); render(); }, { variant: 'primary' })])]));
    }, failed);
  }
  function aiMetaphor(s) {
    var A = AIx(); if (!A || V.busy) { return; }
    var p = App().project(), scene = p.scenes.filter(function (x) { return x.id === s.id; })[0];
    busy('💡 Finding metaphors for scene ' + s.n + '…');
    A.metaphorIdeas(scene, p, { story: storyNow() }).then(function (ideas) {
      V.busy = false;
      var box = V.dlg.querySelector('#wb-sv-preview'); clear(box); box.hidden = false;
      var list = el('div', { class: 'wb-sv-ideas' });
      ideas.forEach(function (x) {
        list.appendChild(el('div', { class: 'wb-sv-idea' }, [el('strong', { text: x.metaphor }), el('span', { class: 'wb-hint', text: x.why }), el('span', { text: '✏️ ' + x.describe }),
          btn('Use this', function () { useMetaphor(s, x); }, { variant: 'primary' })]));
      });
      box.appendChild(el('div', { class: 'wb-sv-pv-card' }, [el('h3', { class: 'wb-sv-pv-title', text: '💡 Metaphors for "' + (s.title || 'scene ' + s.n) + '"' }), list,
        el('div', { class: 'wb-dialog-actions' }, [btn('Cancel', hidePreview, { variant: 'ghost' })])]));
    }, failed);
  }
  function useMetaphor(s, idea) {
    var A = AIx(), p = App().project(), scene = p.scenes.filter(function (x) { return x.id === s.id; })[0];
    if (!scene) { return; }
    busy('✏️ Drawing "' + idea.describe + '"…');
    var free = A.freeRegions(scene, A.dims(p)), region = free.indexOf('right') >= 0 ? 'right' : free[0] || 'center';
    A.addVisuals(scene, p, [{ kind: 'svg', describe: idea.describe, region: region }]).then(function (r) {
      V.busy = false; hidePreview();
      App().commit(function (d) {
        var x = d.scenes.filter(function (y) { return y.id === s.id; })[0];
        if (x) { x.elements = x.elements.concat(r.elements); }
      });
      var st = storyNow(); st.scenes[s.id] = Object.assign({}, st.scenes[s.id] || {}, { metaphor: idea.metaphor }); saveStory(st);
      render();
    }, failed);
  }
  /** before / after preview of a patch set; ✓ Apply replaces the scenes as one undo step */
  function showPatch(label, r) {
    V.busy = false;
    var A = AIx(), box = V.dlg.querySelector('#wb-sv-preview'), before = A.scriptText(App().project()), after = A.scriptText(r.project);
    clear(box); box.hidden = false;
    var card = el('div', { class: 'wb-sv-pv-card', role: 'region', 'aria-label': 'Suggested changes' });
    card.appendChild(el('h3', { class: 'wb-sv-pv-title', text: '✨ ' + label }));
    if (r.summary) { card.appendChild(el('p', { text: r.summary })); }
    var mb = model(App().project(), storyNow(), V.target), ma = model(r.project, r.story, V.target);
    card.appendChild(el('p', { class: 'wb-hint', text: 'Length: ' + fmtSec(mb.total) + ' → ' + fmtSec(ma.total) + (V.target ? ' (target ' + fmtSec(V.target) + ')' : '') + ' · ' + mb.scenes.length + ' → ' + ma.scenes.length + ' scenes' }));
    var list = el('ul', { class: 'wb-review-list' });
    r.changes.concat(r.notes || []).forEach(function (c) { list.appendChild(el('li', { text: c })); });
    card.appendChild(list);
    var diff = el('div', { class: 'wb-sv-diff' });
    var done = false;
    if (root.SNEAI && typeof root.SNEAI.sideBySide === 'function') {
      try { root.SNEAI.sideBySide(diff, before, after, { labels: ['Now', 'Suggested'], context: 3 }); done = true; } catch (e) { done = false; }
    }
    if (!done) {
      clear(diff); diff.classList.add('is-plain');
      diff.appendChild(el('div', {}, [el('strong', { text: 'Now' }), el('pre', { text: before })]));
      diff.appendChild(el('div', {}, [el('strong', { text: 'Suggested' }), el('pre', { text: after })]));
    }
    card.appendChild(diff);
    card.appendChild(el('div', { class: 'wb-dialog-actions' }, [btn('Cancel', hidePreview, { variant: 'ghost' }), btn('✓ Apply', function () { applyPatch(r); }, { variant: 'primary', cls: 'wb-sv-apply' })]));
    box.appendChild(card);
    var ap = card.querySelector('.wb-sv-apply'); if (ap) { ap.focus(); }
  }
  function applyPatch(r) {
    App().commit(function (d) { d.title = r.project.title || d.title; d.scenes = JSON.parse(JSON.stringify(r.project.scenes)); });
    saveStory(r.story);
    hidePreview();
    render();
  }

  // ── the ✨ Make a video storyboard review: pacing, ✨ Fit to length, cast, beat / metaphor per card ──
  function decorateStoryboard(o) {
    var A = AIx(); if (!A || !o || !o.head || !o.script) { return; }
    var sc = o.script, target = Number((o.opts && o.opts.length) || (sc.pacing && sc.pacing.target)) || 0;
    var old = o.head.parentNode && o.head.parentNode.querySelector('.wb-sv-sb'); if (old) { old.remove(); }
    var line = el('span', { class: 'wb-sv-sb-pace' });
    function pace() {
      var rep = A.pacingReport(sc.scenes, target), cls = !target ? '' : rep.ok ? 'is-ok' : Math.abs(rep.delta) <= 0.25 ? 'is-warn' : 'is-bad';
      line.className = 'wb-sv-sb-pace ' + cls;
      line.textContent = '⏱ ' + totalText({ total: rep.total, target: target, delta: rep.delta, ok: rep.ok }) + (rep.tooShort ? ' · ' + rep.tooShort + ' scene' + (rep.tooShort === 1 ? '' : 's') + ' under 5 s' : '') + (rep.tooLong ? ' · ' + rep.tooLong + ' over 12 s' : '');
      fit.hidden = !target || rep.ok;
    }
    var fit = btn('✨ Fit to ' + fmtSec(target), function () {
      fit.disabled = true; fit.textContent = '✨ Fitting…';
      A.fitStoryboard(sc, { length: target, goal: o.opts && o.opts.goal, language: o.opts && o.opts.language }).then(function () { o.rerender(); }, function (e) { fit.disabled = false; fit.textContent = '✨ Fit to ' + fmtSec(target); if (o.onError) { o.onError(e); } });
    }, { variant: 'secondary', title: 'Ask the AI to fit the narration to the chosen length (then paced again: 5-12 s per scene)' });
    var bar = el('div', { class: 'wb-sv-sb' }, [line, fit]);
    if ((sc.cast || []).length) {
      var cast = el('span', { class: 'wb-sv-sb-cast', text: '🎭 ' + sc.cast.map(function (c) { return (c.name || c.role) + ' (' + c.role + ')'; }).join(', ') });
      bar.appendChild(cast);
    }
    if ((sc.arcNotes || []).length) { bar.appendChild(el('span', { class: 'wb-hint', text: sc.arcNotes.join(' ') })); }
    o.head.parentNode.insertBefore(bar, o.head.nextSibling);
    pace();
    var cards = o.list ? o.list.querySelectorAll('.wb-sb') : [];
    Array.prototype.forEach.call(cards, function (card, i) {
      var s = sc.scenes[i]; if (!s) { return; }
      var body = card.querySelector('.wb-sb-body') || card;
      var bits = [];
      if (s.beat) { bits.push(BEAT_LABEL[s.beat] || s.beat); }
      if (s.metaphor) { bits.push('💡 ' + s.metaphor); }
      if ((s.cast || []).length) { bits.push('🎭 ' + s.cast.map(function (c) { var m = (sc.cast || []).filter(function (x) { return x.role === c.role; })[0]; return ((m && m.name) || c.role) + (c.expression ? ' (' + c.expression + ')' : ''); }).join(', ')); }
      var sec = Math.round(A.secondsOf(s.narration));
      var info = el('span', { class: 'wb-sv-sb-line' + (sec < MIN_SEC || sec > MAX_SEC ? ' is-warn' : ''), text: '⏱ ' + sec + ' s' + (bits.length ? ' · ' + bits.join(' · ') : '') });
      var meta = body.querySelector('.wb-sb-meta');
      if (meta && meta.parentNode) { meta.parentNode.insertBefore(info, meta.nextSibling); } else { body.appendChild(info); }
      var ta = card.querySelector('textarea');
      if (ta) { ta.addEventListener('input', function () { var x = Math.round(A.secondsOf(ta.value)); info.textContent = info.textContent.replace(/^⏱ \d+ s/, '⏱ ' + x + ' s'); info.classList.toggle('is-warn', x < MIN_SEC || x > MAX_SEC); pace(); }); }
    });
  }

  function wire() {
    var b = document.getElementById('wb-script-btn');
    if (b && !b.__sneSv) { b.__sneSv = true; b.addEventListener('click', open); }
    if (root.WhiteboardApp) { root.WhiteboardApp.openScript = open; }
  }
  var api = Object.assign({}, pure, { open: open, close: close, render: render, decorateStoryboard: decorateStoryboard, state: function () { return V; }, setGoal: function (g) { V.goal = g; } });
  root.WhiteboardScriptView = api;
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', wire); } else { wire(); }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this));
