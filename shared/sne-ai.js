/**
 * SNEAI — small client for the AI helpers (content scripts and extension pages).
 *
 *   SNEAI.run(task, input, { question, images, leakLabel }) → Promise<text>
 *     Leak Guard "warn" mode asks first; the request goes to background/ai-tasks-bg.js
 *     (SNE_AI_TASK), which uses the user's configured provider. Nothing else is called.
 *   SNEAI.card({ title, subtitle }) → floating pink + white glass result card (shadow DOM):
 *     card.loading(msg) / card.markdown(text) / card.code(text, lang) / card.error(msg) /
 *     card.note(text) / card.ask({ placeholder, value, chips, submit }) → Promise<string|null> /
 *     card.actions([{ label, primary, onClick }]) / card.close() / card.onClose(fn)
 *     opts.mount (an element): the card renders inside it instead of floating (no header, no drag, no Esc listener;
 *     the container — e.g. a tab of the 🧾 Record panel — owns those); everything else works the same.
 *   SNEAI.extractCode(text) / SNEAI.extractJson(text) / SNEAI.renderMarkdown(text, container)
 *   SNEAI.saveSnippet(code, { language, scope, name }) → ⭐ dialog → sne_custom_snippets (code views in cards and
 *     sideBySide(…, { snippet: true }) get a ⭐ button; SNEAI.snippetButton(doc, getCode, opts) for other pages)
 *
 * Markdown is rendered by building DOM nodes directly (no innerHTML, no images, only http(s) /
 * mailto links), so an AI answer can never run script or load anything from outside.
 */
(function (root) {
  'use strict';
  if (root.SNEAI) { return; }

  function guard() { return root.SNELeakGuard || null; }

  // an event from the 🎙 dictation pill / review card (a host with data-sne-dictation): the card's own Esc / outside-click
  // handlers must leave it alone — the pill is its own window
  function fromDictation(e) {
    var p = e && typeof e.composedPath === 'function' ? e.composedPath() : [];
    for (var i = 0; i < p.length; i++) { if (p[i] && typeof p[i].hasAttribute === 'function' && p[i].hasAttribute('data-sne-dictation')) { return true; } }
    return false;
  }

  /**
   * 🎙 next to a text box (shared/dictate-button.js; the engine is content/features/dictation.js): speak instead of typing.
   * Web pages get both from the manifest; extension pages load the button script on first use. Quietly nothing where dictation
   * can't run (sandboxed pages, no extension runtime). opts → SNEDictateButton.attach (before / after / parent / root / size …).
   */
  var dictateLoading = null;
  function dictate(input, opts) {
    try {
      if (!input || !root.chrome || !chrome.runtime || !chrome.runtime.sendMessage || !chrome.runtime.id) { return null; }
      if (root.SNEDictateButton) { return root.SNEDictateButton.attach(input, opts); }
      if (!/^(chrome|moz)-extension:$/.test((root.location && root.location.protocol) || '') || !root.document || !chrome.runtime.getURL) { return null; }
      if (!dictateLoading) {
        dictateLoading = new Promise(function (resolve) {
          var s = root.document.createElement('script');
          s.src = chrome.runtime.getURL('shared/dictate-button.js');
          s.onload = function () { resolve(!!root.SNEDictateButton); };
          s.onerror = function () { resolve(false); };
          (root.document.head || root.document.documentElement).appendChild(s);
        });
      }
      dictateLoading.then(function (ok) { if (ok && input.isConnected !== false) { root.SNEDictateButton.attach(input, opts); } });
    } catch (e) { /* a mic is a convenience: never break the card for it */ }
    return null;
  }

  function leakCfg() {
    var g = guard();
    return new Promise(function (resolve) {
      var keys = [g.STORAGE_KEY].concat(g.SKIP_KEY ? [g.SKIP_KEY] : []);
      try {
        chrome.storage.local.get(keys, function (d) {
          var skip = !!(g.SKIP_KEY && d && d[g.SKIP_KEY] && d[g.SKIP_KEY].on);
          resolve(g.normalize(d && d[g.STORAGE_KEY], g.SKIP_KEY ? { skip: skip } : undefined));
        });
      } catch (e) { resolve(g.normalize(null)); }
    });
  }
  /** A gate decision: send?, redacted?, apply(str) → the string to send, applyHistory(msgs) → messages to send. */
  // 🎭 choice 'pseudonymize': one session for the whole send (input, question, history) → consistent tokens;
  // restore(answer) puts the real values back (JSON parts stay valid). Other choices: restore is a pass-through.
  // keep: exact values the user unticked in the dialog ("hide" off) — redact / pseudonymise leave them as they are,
  // for every string of the send (input, question, history), exactly as the dialog's preview showed.
  function gateResult(choice, cfg, text, keep) {
    var g = guard(), red = choice === 'redact' && !!g;
    var keepList = Array.isArray(keep) && keep.length ? keep.map(String) : null;
    var cfgK = keepList ? Object.assign({}, cfg, { keep: keepList }) : cfg;
    var pseudo = choice === 'pseudonymize' && !!(g && g.createSession) ? g.createSession(cfg) : null;
    if (pseudo && keepList && pseudo.cfg) { pseudo.cfg.keep = keepList; }
    if (pseudo && g.reserveText) { g.reserveText(pseudo, String(text || '')); }
    function apply(s) {
      if (s == null) { return s; }
      if (pseudo) { return g.pseudonymize(String(s), pseudo).text; }
      return red ? g.redact(String(s), cfgK).text : s;
    }
    return {
      send: choice !== 'cancel', redacted: red || !!pseudo, pseudonymized: !!pseudo, choice: choice, apply: apply, kept: keepList || [],
      applyHistory: function (h) { return (red || pseudo) && Array.isArray(h) ? h.map(function (m) { return m && typeof m.content === 'string' ? Object.assign({}, m, { content: apply(m.content) }) : m; }) : h; },
      restore: function (answer) { return pseudo && typeof answer === 'string' ? g.unmap(answer, pseudo) : answer; },
      restoreDeep: function (v) { return pseudo ? g.unmapDeep(v, pseudo) : v; }
    };
  }
  /**
   * Leak Guard warn mode: when the text has findings, ask 🛡 Redact and send (default) / 🎭 Pseudonymise and send /
   * Send as is / Cancel. Pseudonymise: send gate.apply(x) as usual and show gate.restore(answer) (real values back).
   * → Promise<gateResult>. Callers send gate.apply(x) for every string (input, question, history: applyHistory).
   * opts { images: true } notes that pictures go unchanged; opts.noRedact hides the redact choice (legacy callers).
   * Redact mode and off need no question here (redact mode is applied in the service worker).
   */
  function leakGate(text, label, opts) {
    opts = opts || {};
    var g = guard();
    if (!g || !(root.chrome && chrome.storage && chrome.storage.local)) { return Promise.resolve(gateResult('send')); }
    return leakCfg().then(function (cfg) {
      if (cfg.mode !== 'warn') { return gateResult('send', cfg); }
      var found = g.scan(String(text || ''), cfg);
      if (!found.length) { return gateResult('send', cfg); }
      return leakDialog(found, label, opts, g, cfg, String(text || '')).then(function (r) {
        return typeof r === 'string' ? gateResult(r, cfg, text) : gateResult(r.choice, cfg, text, r.keep);
      });
    });
  }
  /** Legacy boolean check (callers that cannot apply a redaction): Send as is / Cancel only. */
  function leakGuardOk(text, label) {
    return leakGate(text, label, { noRedact: true }).then(function (r) { return r.send; });
  }
  var LEAK_CSS = ':host{all:initial}.ov{position:fixed;inset:0;z-index:2147483646;background:rgba(27, 0, 14, .28);display:flex;align-items:center;justify-content:center;font:13px/1.45 var(--sne-font-ui,-apple-system,"Segoe UI",Roboto,sans-serif);color:var(--sne-text,#3b0a24)}' +
    '.dl{width:min(760px,94vw);max-height:calc(100vh - 40px);overflow:auto;box-sizing:border-box;background:var(--sne-surface,#fff);color:var(--sne-text,#3b0a24);border:1px solid var(--sne-accent-border,rgba(226, 0, 116, .35));border-radius:14px;box-shadow:0 18px 50px rgba(66, 0, 34, .28);padding:16px 18px}' +
    '.dl.dark{--sne-surface:#1f1118;--sne-surface-2:#2a1720;--sne-text:#f8e8f0;--sne-text-muted:#d6b3c5;--sne-border:#4a2b3b;--sne-accent-border:rgba(245, 140, 195, .45);--sne-accent-soft:rgba(226, 0, 116, .22);--sne-accent-text:#f58cc3}' +
    'h2{margin:0 0 6px;font-size:15px;color:var(--sne-accent-text,#be185d)}.sub{color:var(--sne-text-muted,#7a4966);margin:0 0 10px}' +
    '.note{font-size:12px;color:var(--sne-text-muted,#7a4966);margin:10px 0 12px}.row{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}' +
    'button{font:inherit;padding:7px 14px;border-radius:9px;border:1px solid var(--sne-accent-border,rgba(226, 0, 116, .3));background:var(--sne-surface,#fff);color:var(--sne-accent-text,#9d174d);cursor:pointer}button:hover{background:var(--sne-accent-soft,#fce7f3)}' +
    'button.pri{background:linear-gradient(135deg,#e20074,#ff75b9);color:#fff;border-color:transparent;font-weight:600}button.pri:hover{filter:brightness(1.05)}button:focus-visible,input:focus-visible{outline:2px solid #ff75b9;outline-offset:2px}' +
    '.ov{-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);animation:sne-lk-o .2s ease backwards}.dl{animation:sne-lk-d .26s cubic-bezier(.2,.8,.2,1) backwards}' +
    '@keyframes sne-lk-o{from{opacity:0}}@keyframes sne-lk-d{from{opacity:0;transform:translateY(8px) scale(.97)}}@media (prefers-reduced-motion:reduce){.ov,.dl{animation:none}}';
  // Shared findings view (the gate dialog, the chat's warn card, Field Assist): own `slv-` classes, kit tokens with fallbacks.
  var LEAK_VIEW_CSS = '.slv{font-size:12.5px;color:var(--sne-text,#3b0a24)}.slv-head{display:flex;align-items:center;gap:8px;justify-content:space-between;margin:0 0 6px;font-weight:600}' +
    '.slv-list{max-height:260px;overflow:auto;border:1px solid var(--sne-border,#fde2ef);border-radius:9px}' +
    '.slv-row{display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px 10px;padding:6px 10px;border-top:1px solid var(--sne-border,#fdf0f7)}.slv-row:first-child{border-top:0}.slv-row.slv-off{opacity:.72}' +
    '.slv-chk{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;color:var(--sne-text-muted,#7a4966);cursor:pointer;white-space:nowrap}' +
    '.slv-kind{font-weight:600;color:var(--sne-accent-text,#9d174d);min-width:110px}.slv-n{font-size:11px;color:var(--sne-text-muted,#7a4966);white-space:nowrap}' +
    '.slv-val{flex:1 1 220px;min-width:0;font-family:var(--sne-font-mono,Consolas,"Courier New",monospace);background:var(--sne-surface-2,#fff5fa);border:1px solid var(--sne-border,#fde2ef);border-radius:7px;padding:1px 7px;white-space:pre-wrap;word-break:break-all;overflow-wrap:anywhere}' +
    '.slv-files{flex-basis:100%;font-size:11px;color:var(--sne-text-muted,#7a4966)}' +
    '.slv button{font:inherit;font-size:11.5px;padding:2px 9px;border-radius:7px;border:1px solid var(--sne-accent-border,rgba(226, 0, 116, .3));background:var(--sne-surface,#fff);color:var(--sne-accent-text,#9d174d);cursor:pointer}' +
    '.slv button:hover{background:var(--sne-accent-soft,#fce7f3)}.slv-pv{margin-top:10px}.slv-seg{display:inline-flex;gap:4px;margin:0 0 6px;flex-wrap:wrap}' +
    '.slv .slv-seg button[aria-selected="true"]{background:#e20074;color:#fff;border-color:transparent}' +
    '.slv-pnote{font-size:11.5px;color:var(--sne-text-muted,#7a4966);margin:0 0 6px}' +
    '.slv-text{margin:0;max-height:240px;overflow:auto;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;font-family:var(--sne-font-mono,Consolas,"Courier New",monospace);font-size:12px;line-height:1.5;background:var(--sne-surface-2,#fffafc);border:1px solid var(--sne-border,#fde2ef);border-radius:9px;padding:8px 10px}' +
    '.slv-hit{background:rgba(226, 0, 116, .10);border-bottom:2px solid #e20074;border-radius:3px}.slv-rep{background:rgba(226, 0, 116, .16);color:var(--sne-accent-text,#9d174d);border-radius:3px;padding:0 2px}' +
    '.slv-kept{background:rgba(245, 158, 11, .16);border-bottom:2px dotted #d97706;border-radius:3px}';

  function leakValueOf(f) { return String(f && f.value != null ? f.value : (f && f.match) || ''); }
  /** Findings grouped by exact value → [{value, label, category, type, count, files}] (first-seen order). */
  function leakGroups(findings) {
    var by = Object.create(null), out = [];
    (findings || []).forEach(function (f) {
      var v = leakValueOf(f);
      if (!by[v]) { by[v] = { value: v, label: f.label || f.type || 'value', category: f.category, type: f.type, count: 0, files: [] }; out.push(by[v]); }
      by[v].count++;
      if (f.file && by[v].files.indexOf(f.file) < 0) { by[v].files.push(f.file); }
    });
    return out;
  }
  function escReLeak(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function leakDarkFor(doc) {
    try {
      var de = doc && doc.documentElement, t = de && typeof de.getAttribute === 'function' ? de.getAttribute('data-theme') : null;
      if (t) { return t === 'dark'; }
      var ext = root.location && /^(chrome|moz)-extension:$/.test(root.location.protocol || '');
      return !!(ext && root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (e) { return false; }
  }
  /**
   * The values Leak Guard found, for the user to decide: one row per distinct value with its kind and how often it
   * occurs (the REAL value, whole; secrets masked until 👁 Show), a "hide" tick per row (unticked = sent as it is by
   * Redact / Pseudonymise) and a preview of exactly what each choice sends (As is · Redacted · Pseudonymised).
   *   SNEAI.leakFindingsView(doc, text, findings, { guard, cfg, keepable (default true), tabs: ['send','redact','pseudonymize'],
   *     pseudoKeep (default true: unticked values stay in the pseudonymised text), pseudoNote, styleRoot, onChange })
   *   → { el, keep() → [values unticked], groups, setTab(id), tab(), reveal(value, on), render() }
   * Text only (textContent / spans), nothing is cut; the preview text scrolls.
   */
  function leakFindingsView(doc, text, findings, opts) {
    opts = opts || {};
    var g = opts.guard || guard(), cfg = opts.cfg || (g ? g.normalize(null) : {});
    text = String(text == null ? '' : text);
    var groups = leakGroups(findings && findings.length ? findings : (g ? g.scan(text, cfg) : []));
    var keepable = opts.keepable !== false;
    var tabs = (opts.tabs || ['send', 'redact', 'pseudonymize']).filter(function (t) { return t === 'send' || (g && (t === 'redact' || (t === 'pseudonymize' && g.createSession))); });
    var revealed = Object.create(null), checks = [], segBtns = {}, cur = tabs.indexOf('redact') >= 0 ? 'redact' : tabs[0];
    function add(parent, tag, cls, txt) { var e = doc.createElement(tag); if (cls) { e.className = cls; } if (txt != null) { e.textContent = txt; } parent.appendChild(e); return e; }
    var sr = opts.styleRoot || (doc.head || null);
    if (sr && !(sr.querySelector && sr.querySelector('style[data-sne-leak-view-css]'))) {
      var st = doc.createElement('style'); st.setAttribute('data-sne-leak-view-css', ''); st.textContent = LEAK_VIEW_CSS; sr.appendChild(st);
    }
    var wrap = doc.createElement('div'); wrap.className = 'slv';
    var secretGroups = groups.filter(function (x) { return x.category === 'secrets'; });
    var head = add(wrap, 'div', 'slv-head');
    add(head, 'span', '', groups.length + (groups.length === 1 ? ' value' : ' different values') + ' found' + (keepable ? ' — untick one to send it as it is' : ''));
    var showAll = null;
    if (secretGroups.length) { showAll = add(head, 'button', '', '👁 Show all secrets'); showAll.type = 'button'; }
    // ✨ Check with AI: a second opinion on the flagged personal / network values (never secrets), only after the user
    // agreed to send exactly those values (with a few words around each) to their own AI provider
    var aiGroups = groups.filter(function (x) { return x.category !== 'secrets'; });
    var aiBtn = null, aiNote = null;
    if (keepable && opts.aiCheck !== false && aiGroups.length && root.chrome && chrome.runtime && chrome.runtime.sendMessage) {
      aiBtn = add(head, 'button', '', '✨ Check with AI'); aiBtn.type = 'button';
      aiBtn.title = 'Ask your AI provider which of the flagged names / IDs / hosts are really personal data (secrets are never sent)';
      aiBtn.setAttribute('data-slv-ai', '');
    }
    if (aiBtn) { aiNote = add(wrap, 'p', 'slv-pnote', ''); aiNote.setAttribute('data-slv-ai-note', ''); aiNote.setAttribute('role', 'status'); }
    var list = add(wrap, 'div', 'slv-list');
    var aiVerdictEls = [];
    var valEls = [], eyeBtns = [];
    function isSecret(gr) { return gr.category === 'secrets'; }
    function shownValue(v, gr) { return isSecret(gr) && !revealed[v] && g ? g.mask(v) : v; }
    function groupOf(v) { for (var i = 0; i < groups.length; i++) { if (groups[i].value === v) { return groups[i]; } } return null; }
    groups.forEach(function (gr, i) {
      var row = add(list, 'div', 'slv-row'); row.setAttribute('data-slv-row', String(i));
      if (keepable) {
        var lab = add(row, 'label', 'slv-chk');
        var cb = doc.createElement('input'); cb.type = 'checkbox'; cb.checked = true; cb.setAttribute('data-slv-hide', String(i));
        cb.setAttribute('aria-label', 'Hide this ' + gr.label + ' (replace it when redacting or pseudonymising)');
        lab.appendChild(cb); add(lab, 'span', '', 'hide');
        cb.addEventListener('change', function () { row.className = 'slv-row' + (cb.checked ? '' : ' slv-off'); render(); });
        checks.push({ cb: cb, value: gr.value });
      }
      add(row, 'span', 'slv-kind', gr.label);
      add(row, 'span', 'slv-n', gr.count > 1 ? '×' + gr.count : '×1');
      var val = add(row, 'span', 'slv-val', shownValue(gr.value, gr)); val.setAttribute('data-slv-value', String(i));
      valEls.push({ el: val, gr: gr });
      if (isSecret(gr)) {
        var eye = add(row, 'button', '', '👁 Show'); eye.type = 'button'; eye.setAttribute('data-slv-eye', String(i));
        eye.addEventListener('click', function () { reveal(gr.value, !revealed[gr.value]); });
        eyeBtns.push({ el: eye, gr: gr });
      }
      if (gr.files.length) { add(row, 'span', 'slv-files', 'In: ' + gr.files.join(', ')); }
      var verdict = add(row, 'span', 'slv-files', ''); verdict.hidden = true; verdict.setAttribute('data-slv-verdict', String(i));
      aiVerdictEls.push(verdict);
    });
    if (aiBtn) {
      aiBtn.addEventListener('click', function () {
        var n = aiGroups.length;
        var ask = 'Send the ' + n + ' flagged value' + (n === 1 ? '' : 's') + ' (names, IDs, hosts — no secrets), each with a few words ' +
          'around it, to your AI provider so it can say which are really personal data?';
        if (root.confirm && !root.confirm(ask)) { return; }
        aiBtn.disabled = true; aiNote.textContent = '✨ Checking ' + n + ' value' + (n === 1 ? '' : 's') + ' with your AI provider…';
        aiCheckGroups(text, aiGroups).then(function (res) {
          var off = 0;
          groups.forEach(function (gr, i) {
            var v = res[gr.value];
            if (!v) { return; }
            aiVerdictEls[i].hidden = false;
            aiVerdictEls[i].textContent = (v.sensitive ? '✨ AI: looks real' : '✨ AI: not personal') + (v.reason ? ' — ' + v.reason : '');
            if (!v.sensitive) {
              var c = checks.filter(function (x) { return x.value === gr.value; })[0];
              if (c && c.cb.checked) { c.cb.checked = false; c.cb.parentNode.parentNode.className = 'slv-row slv-off'; off++; }
            }
          });
          aiNote.textContent = '✨ The AI unticked ' + off + ' value' + (off === 1 ? '' : 's') + ' it judged not personal — check them, you decide.';
          aiBtn.disabled = false;
          render();
        }, function (e) {
          aiNote.textContent = '✨ AI check failed: ' + ((e && e.message) || e);
          aiBtn.disabled = false;
        });
      });
    }
    if (showAll) {
      showAll.addEventListener('click', function () {
        var on = !secretGroups.every(function (x) { return revealed[x.value]; });
        secretGroups.forEach(function (x) { revealed[x.value] = on; });
        refreshValues(); render();
      });
    }
    function refreshValues() {
      valEls.forEach(function (x) { x.el.textContent = shownValue(x.gr.value, x.gr); });
      eyeBtns.forEach(function (x) { x.el.textContent = revealed[x.gr.value] ? '🙈 Hide' : '👁 Show'; });
      if (showAll) { showAll.textContent = secretGroups.every(function (x) { return revealed[x.value]; }) ? '🙈 Hide all secrets' : '👁 Show all secrets'; }
    }
    function reveal(v, on) { revealed[v] = !!on; refreshValues(); render(); }
    function keep() { return checks.filter(function (c) { return !c.cb.checked; }).map(function (c) { return c.value; }); }

    // ── preview of what each choice sends ──
    var pv = add(wrap, 'div', 'slv-pv');
    var seg = add(pv, 'div', 'slv-seg'); seg.setAttribute('role', 'tablist'); seg.setAttribute('aria-label', 'Preview what is sent');
    var LABELS = { send: 'As is', redact: '🛡 Redacted', pseudonymize: '🎭 Pseudonymised' };
    tabs.forEach(function (t) {
      var b = add(seg, 'button', '', LABELS[t]); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('data-slv-tab', t);
      b.addEventListener('click', function () { setTab(t); });
      segBtns[t] = b;
    });
    var pnote = add(pv, 'p', 'slv-pnote', '');
    var pre = add(pv, 'pre', 'slv-text'); pre.setAttribute('data-slv-preview', ''); pre.setAttribute('tabindex', '0');
    function span(cls, s, attr) { if (!s) { return; } var e = add(pre, 'span', cls, s); if (attr) { e.setAttribute(attr, ''); } return e; }
    function previewFindings() { return g ? g.scan(text, cfg) : []; }
    function renderPositions(mode, kept) {
      var pos = 0;
      previewFindings().forEach(function (f) {
        if (f.start < pos) { return; }
        span('', text.slice(pos, f.start));
        var gr = groupOf(f.value) || { category: f.category };
        var isKept = kept.indexOf(f.value) >= 0;
        if (mode === 'redact' && !isKept) { span('slv-rep', '[REDACTED_' + f.type + ']', 'data-slv-rep'); }
        else { span(isKept ? 'slv-kept' : 'slv-hit', shownValue(f.value, gr)); }
        pos = f.end;
      });
      span('', text.slice(pos));
    }
    function renderPseudo(kept) {
      var s = g.createSession(cfg);
      if (kept.length && s.cfg) { s.cfg.keep = kept.slice(); }
      if (g.reserveText) { g.reserveText(s, text); }
      var out = g.pseudonymize(text, s).text;
      var marks = Object.create(null);
      (s.tokens || []).forEach(function (t) { marks[t.token] = 'rep'; });
      kept.forEach(function (v) { if (!marks[v]) { marks[v] = 'kept'; } });
      var keys = Object.keys(marks).filter(Boolean).sort(function (a, b) { return b.length - a.length; });
      if (!keys.length) { span('', out); return; }
      var re = new RegExp(keys.map(escReLeak).join('|'), 'g'), m, pos = 0;
      while ((m = re.exec(out))) {
        span('', out.slice(pos, m.index));
        if (marks[m[0]] === 'rep') { span('slv-rep', m[0], 'data-slv-rep'); } else { span('slv-kept', shownValue(m[0], groupOf(m[0]) || {})); }
        pos = m.index + m[0].length;
      }
      span('', out.slice(pos));
    }
    function render() {
      pre.textContent = '';
      var kept = keep();
      tabs.forEach(function (t) { segBtns[t].setAttribute('aria-selected', t === cur ? 'true' : 'false'); });
      var note = cur === 'send' ? 'The text exactly as typed, with every value above.'
        : cur === 'redact' ? 'Each ticked value becomes a placeholder such as [REDACTED_EMAIL]; the AI sees the rest.'
          : (opts.pseudoNote || 'Each ticked value becomes a consistent token such as [EMAIL_1]; the answer shows the real values again.');
      if (kept.length && cur !== 'send' && !(cur === 'pseudonymize' && opts.pseudoKeep === false)) { note += ' ' + kept.length + ' unticked value' + (kept.length === 1 ? ' is' : 's are') + ' sent as is.'; }
      pnote.textContent = note;
      if (cur === 'pseudonymize') { renderPseudo(opts.pseudoKeep === false ? [] : kept); }
      else { renderPositions(cur, cur === 'send' ? [] : kept); }
      if (typeof opts.onChange === 'function') { try { opts.onChange(kept); } catch (e) { /* ignore */ } }
    }
    function setTab(t) { if (tabs.indexOf(t) >= 0) { cur = t; render(); } }
    render();
    return { el: wrap, keep: keep, groups: groups, setTab: setTab, tab: function () { return cur; }, reveal: reveal, render: render, preview: pre };
  }

  /**
   * ✨ The AI's verdict on flagged values: [{value, label}] + the text they came from → Promise<{value: {sensitive, reason}}>.
   * Each value goes with ~60 characters on each side of its first occurrence; task 'leak-guard-check' (not redacted
   * again by the service worker — the user agreed to send exactly these). A value the AI doesn't answer for stays ticked.
   */
  function aiCheckGroups(text, list) {
    var items = list.map(function (gr, i) {
      var at = text.indexOf(gr.value), ctx = '';
      if (at >= 0) { ctx = text.slice(Math.max(0, at - 60), at + gr.value.length + 60).replace(/\s+/g, ' '); } // cap-ok: a few words of context around a flagged value (the user agreed to send it)
      return { id: 'V' + (i + 1), kind: gr.label, value: gr.value, context: ctx };
    });
    return new Promise(function (resolve, reject) {
      try {
        chrome.runtime.sendMessage({ type: 'SNE_AI_TASK', payload: { task: 'leak-guard-check', input: JSON.stringify({ items: items }) } }, function (resp) {
          var err = chrome.runtime.lastError ? chrome.runtime.lastError.message : resp && resp.error;
          if (err) { reject(new Error(err)); return; }
          var parsed = extractJson(resp && resp.text) || {};
          var out = {};
          (Array.isArray(parsed.items) ? parsed.items : []).forEach(function (it) {
            var n = /^V(\d+)$/.exec(String(it && it.id || ''));
            var src = n ? items[Number(n[1]) - 1] : null;
            if (src && typeof it.sensitive === 'boolean') { out[src.value] = { sensitive: it.sensitive, reason: String(it.reason || '') }; }
          });
          resolve(out);
        });
      } catch (e) { reject(e); }
    });
  }

  /** The dialog → Promise<{choice: 'redact'|'pseudonymize'|'send'|'cancel', keep}>; falls back to confirm() without a document. */
  function leakDialog(found, label, opts, g, cfg, text) {
    var summary = g.summarize(found), what = label || 'the text';
    var doc = root.document;
    if (!doc || !doc.body || !doc.createElement('div').attachShadow) {
      if (!opts.noRedact && root.confirm('Leak Guard found possible sensitive data in ' + what + ': ' + summary + '.\n\nOK = redact it and send · Cancel = more choices')) { return Promise.resolve('redact'); }
      return Promise.resolve(root.confirm('Send ' + what + ' to the AI as it is (not redacted)?') ? 'send' : 'cancel');
    }
    return new Promise(function (resolve) {
      var host = doc.createElement('div'); host.setAttribute('data-sne-leak-dialog', '');
      var sh = host.attachShadow({ mode: 'open' }), st = doc.createElement('style'); st.textContent = LEAK_CSS; sh.appendChild(st);
      var ov = doc.createElement('div'); ov.className = 'ov';
      var dl = doc.createElement('div'); dl.className = 'dl' + (leakDarkFor(doc) ? ' dark' : ''); dl.setAttribute('role', 'dialog'); dl.setAttribute('aria-modal', 'true'); dl.setAttribute('aria-label', 'Leak Guard');
      function add(parent, tag, cls, text) { var e = doc.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } parent.appendChild(e); return e; }
      add(dl, 'h2', '', '🛡 Leak Guard — ' + found.length + (found.length === 1 ? ' value' : ' values') + ' found in ' + what);
      add(dl, 'p', 'sub', 'Possible sensitive data: ' + summary + '. Check the values, untick any that are fine to send, and pick what to send.');
      var viewHost = add(dl, 'div', '');
      add(dl, 'p', 'note', opts.noRedact ? 'This feature cannot redact here. Send it as it is, or cancel and remove the values yourself.'
        : '🛡 Redact replaces each ticked value with a placeholder such as [REDACTED_EMAIL] before anything is sent; the AI still sees the rest. 🎭 Pseudonymise sends consistent tokens such as [EMAIL_1] instead and puts the real values back into the answer.' + (opts.images ? ' Pictures are sent unchanged.' : ''));
      var row = add(dl, 'div', 'row');
      var bCancel = add(row, 'button', '', 'Cancel'); bCancel.type = 'button';
      var bSkip = null;
      if (g.setSkip && !(g.policyForced && g.policyForced())) {
        bSkip = add(row, 'button', '', '⏸ Skip for this session'); bSkip.type = 'button';
        bSkip.title = 'Send as is now and don\'t check again until the browser is closed (Options → Leak Guard turns it back on)';
      }
      var bSend = add(row, 'button', '', 'Send as is'); bSend.type = 'button'; bSend.title = 'Send the original text, including the values listed above';
      var bRed = null;
      var bPseudo = null;
      if (!opts.noRedact && g.createSession) { bPseudo = add(row, 'button', '', '🎭 Pseudonymise and send'); bPseudo.type = 'button'; bPseudo.title = 'Send tokens such as [EMAIL_1] (the same value always gets the same token) and show the answer with the real values'; }
      if (!opts.noRedact) { bRed = add(row, 'button', 'pri', '🛡 Redact and send'); bRed.type = 'button'; }
      // built after the buttons (they come first in the focus order of older callers' tests); shown above them
      var view = leakFindingsView(doc, text, found, { guard: g, cfg: cfg, keepable: !opts.noRedact, styleRoot: sh,
        tabs: opts.noRedact ? ['send'] : ['send', 'redact', 'pseudonymize'] });
      viewHost.appendChild(view.el);
      ov.appendChild(dl); sh.appendChild(ov);
      var prev = doc.activeElement;
      function done(v) { doc.removeEventListener('keydown', onKey, true); host.remove(); try { if (prev && prev.focus) { prev.focus(); } } catch (e) { /* ignore */ } resolve({ choice: v, keep: v === 'cancel' || v === 'send' ? [] : view.keep() }); }
      function focusables() {
        var out = [];
        (function walk(n) { (n.children || []).forEach(function (c) { var tg = String(c.tagName || '').toLowerCase(); if (tg === 'button' || tg === 'input' || (tg === 'pre' && c.getAttribute && c.getAttribute('tabindex') === '0')) { out.push(c); } walk(c); }); })(dl);
        return out;
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done('cancel'); }
        else if (e.key === 'Tab') {
          var bs = focusables(); if (!bs.length) { return; }
          var i = bs.indexOf(sh.activeElement);
          e.preventDefault(); e.stopPropagation();
          bs[i < 0 ? 0 : (i + (e.shiftKey ? bs.length - 1 : 1)) % bs.length].focus();
        }
      }
      bCancel.addEventListener('click', function () { done('cancel'); });
      bSend.addEventListener('click', function () { done('send'); });
      if (bSkip) { bSkip.addEventListener('click', function () { g.setSkip(true).then(function () { done('send'); }); }); }
      if (bRed) { bRed.addEventListener('click', function () { done('redact'); }); }
      if (bPseudo) { bPseudo.addEventListener('click', function () { done('pseudonymize'); }); }
      ov.addEventListener('mousedown', function (e) { if (e.target === ov) { e.preventDefault(); } });
      doc.addEventListener('keydown', onKey, true);
      (doc.body || doc.documentElement).appendChild(host);
      (bRed || bSend).focus();
    });
  }

  function run(task, input, opts) {
    opts = opts || {};
    if (!(root.chrome && chrome.runtime && chrome.runtime.sendMessage)) {
      return Promise.reject(new Error('AI is only available inside the extension.'));
    }
    var text = String(input == null ? '' : input), question = opts.question || '', history = opts.history || null;
    // Nothing is clipped: the whole input goes to the provider. Only when the model's context window is
    // too small does the user get the choice to send a condensed ("compacted") version.
    function send(compact) {
      return new Promise(function (resolve, reject) {
        try {
          chrome.runtime.sendMessage({ type: 'SNE_AI_TASK', payload: {
            task: task, input: text, question: question, images: opts.images || null,
            history: history, compact: !!compact
          } }, function (resp) {
            var err = chrome.runtime.lastError ? chrome.runtime.lastError.message : resp && resp.error;
            if (err || !resp) {
              var e = new Error(err || 'No response from the AI');
              if (resp && resp.contextTooLong) { e.contextTooLong = true; }
              reject(e);
              return;
            }
            resolve(String(resp.text || ''));
          });
        } catch (e) { reject(e); }
      });
    }
    var histText = Array.isArray(history) ? history.map(function (m) { return m && typeof m.content === 'string' ? m.content : ''; }).join('\n') : '';
    return leakGate(text + '\n' + question + (histText ? '\n' + histText : ''), opts.leakLabel, { images: !!(opts.images && opts.images.length) }).then(function (gate) {
      if (!gate.send) { var c = new Error('Cancelled'); c.cancelled = true; throw c; }
      if (gate.redacted) { text = gate.apply(text); question = gate.apply(question); history = gate.applyHistory(history); }
      return send(opts.compact).then(gate.restore, function (e) {
        if (!e || !e.contextTooLong || opts.compact || !root.confirm) { throw e; }
        var yes = root.confirm('The input (' + text.length.toLocaleString() + ' characters) is larger than this model\'s ' +
          'context window.\n\nSend compacted? The AI condenses it first (keeping every fact, name, number and code), ' +
          'then answers.');
        if (!yes) { throw e; }
        return send(true).then(gate.restore);
      });
    });
  }

  // ── Parsing helpers ──
  function extractCode(text) {
    var s = String(text || '');
    var m = /```[\w+-]*[ \t]*\r?\n([\s\S]*?)```/.exec(s);
    return (m ? m[1] : s).replace(/\s+$/, '') + '\n';
  }

  function extractJson(text) {
    var s = String(text || '');
    var m = /```(?:json)?[ \t]*\r?\n([\s\S]*?)```/i.exec(s);
    var body = m ? m[1] : s;
    try { return JSON.parse(body); } catch (e) { /* try the outermost braces */ }
    var a = body.indexOf('{'), b = body.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(body.slice(a, b + 1)); } catch (e2) { /* fall through */ } }
    return null;
  }

  // ── ServiceNow Technical Best Practices rule ids (tbp-…) cited in answers → a link to their guide ──
  // Same guide pages / prefixes as shared/sn-tbp-rules.js (SNETbp) and shared/code-rules.js (a test keeps them equal);
  // kept here because many pages render answers without loading the rule catalogue. Links open only on a click.
  var TBP_BASE = 'https://developer.servicenow.com/dev.do#!/guides/brazil/now-platform/tpb-guide/';
  var TBP_PAGES = { script: 'scripting_technical_best_practices', client: 'client_scripting_technical_best_practices',
    br: 'business_rules_technical_best_practices', debug: 'debugging_best_practices', logs: 'logs_and_queues_best_practices',
    us: 'update_set_tbp', xml: 'xml_data_transfer_technical_best_practices' };
  var TBP_ID = /\btbp-(script|client|br|debug|logs|us|xml)-[a-z0-9]+(?:-[a-z0-9]+)*\b/g;
  function tbpLink(id) {
    var m = /^tbp-([a-z]+)-/.exec(String(id || ''));
    return m && TBP_PAGES[m[1]] ? TBP_BASE + TBP_PAGES[m[1]] : '';
  }
  function tbpTitle(id) {
    var T = root.SNETbp, R = root.SNECodeRules;
    var r = (T && T.rule && T.rule(id)) || (R && R.rule && R.rule(id));
    return 'ServiceNow Technical Best Practices' + (r && r.title ? ': ' + r.title : '') + ' (opens developer.servicenow.com)';
  }
  function tbpAnchor(id, label) {
    var a = document.createElement('a');
    a.href = tbpLink(id); a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = label || id; a.title = tbpTitle(id);
    a.setAttribute('data-sne-tbp', id);
    return a;
  }
  /** Appends text to parent; tbp-… rule ids in it become links to their guide (also used for plain-text finding rows). */
  function appendText(parent, text) {
    var s = String(text == null ? '' : text), last = 0, m, re = new RegExp(TBP_ID.source, 'g');
    var doc = parent.ownerDocument || document;
    while ((m = re.exec(s))) {
      if (m.index > last) { parent.appendChild(doc.createTextNode(s.slice(last, m.index))); }
      parent.appendChild(tbpAnchor(m[0]));
      last = re.lastIndex;
    }
    if (last < s.length) { parent.appendChild(doc.createTextNode(s.slice(last))); }
    return parent;
  }
  /** tbp ids cited in a text → [{id, url}] (each once). */
  function tbpCitations(text) {
    var out = [], seen = {}, m, re = new RegExp(TBP_ID.source, 'g'), s = String(text || '');
    while ((m = re.exec(s))) { if (!seen[m[0]]) { seen[m[0]] = true; out.push({ id: m[0], url: tbpLink(m[0]) }); } }
    return out;
  }

  // ── Markdown → DOM (subset: headings, lists, quotes, code, tables, bold / italic / code / links) ──
  function inline(text, parent) {
    var re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\s][^*]*\*)|(\[[^\]]+\]\([^)\s]+\))/g;
    var last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) { appendText(parent, text.slice(last, m.index)); }
      var t = m[0], node;
      if (m[1] && new RegExp('^' + TBP_ID.source + '$').test(t.slice(1, -1))) { node = tbpAnchor(t.slice(1, -1)); }
      else if (m[1]) { node = document.createElement('code'); node.textContent = t.slice(1, -1); }
      else if (m[2] || m[3]) { node = document.createElement('strong'); inline(t.slice(2, -2), node); }
      else if (m[4]) { node = document.createElement('em'); inline(t.slice(1, -1), node); }
      else {
        var lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t);
        if (lm && /^(https?:|mailto:)/i.test(lm[2])) {
          node = document.createElement('a');
          node.href = lm[2]; node.target = '_blank'; node.rel = 'noopener noreferrer';
          node.textContent = lm[1];
        } else { node = document.createTextNode(lm ? lm[1] : t); }
      }
      parent.appendChild(node);
      last = re.lastIndex;
    }
    if (last < text.length) { appendText(parent, text.slice(last)); }
  }

  function renderMarkdown(text, container) {
    var lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    var i = 0, para = [];
    function el(tag, txt) { var e = document.createElement(tag); if (txt != null) { inline(txt, e); } return e; }
    function flush() { if (para.length) { container.appendChild(el('p', para.join(' '))); para = []; } }
    while (i < lines.length) {
      var line = lines[i];
      var fence = /^\s*```\s*([\w+-]*)/.exec(line);
      if (fence) {
        flush();
        var code = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) { code.push(lines[i]); i++; }
        i++;
        var pre = document.createElement('pre'), c = document.createElement('code');
        c.textContent = code.join('\n');
        pre.appendChild(c);
        container.appendChild(pre);
        continue;
      }
      if (!line.trim()) { flush(); i++; continue; }
      var h = /^(#{1,6})\s+(.*)$/.exec(line);
      if (h) { flush(); container.appendChild(el('h' + Math.min(4, h[1].length + 1), h[2])); i++; continue; }
      if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) { flush(); container.appendChild(document.createElement('hr')); i++; continue; }
      if (/^\s*>/.test(line)) {
        flush();
        var q = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) { q.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        container.appendChild(el('blockquote', q.join(' ')));
        continue;
      }
      if (/^\s*\|.*\|\s*$/.test(line) && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        flush();
        var table = document.createElement('table');
        var cells = function (l) { return l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|'); };
        var tr = document.createElement('tr');
        cells(line).forEach(function (t) { tr.appendChild(el('th', t.trim())); });
        table.appendChild(tr);
        i += 2;
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
          var row = document.createElement('tr');
          cells(lines[i]).forEach(function (t) { row.appendChild(el('td', t.trim())); });
          table.appendChild(row);
          i++;
        }
        container.appendChild(table);
        continue;
      }
      var li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
      if (li) {
        flush();
        var ordered = /\d/.test(li[2]);
        var list = document.createElement(ordered ? 'ol' : 'ul');
        while (i < lines.length) {
          var m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
          if (!m) {
            if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && list.lastChild) {
              list.lastChild.appendChild(document.createTextNode(' '));
              inline(lines[i].trim(), list.lastChild);
              i++;
              continue;
            }
            break;
          }
          var item = el('li', m[3]);
          if (m[1].length >= 2 && list.lastChild) { item.style.marginLeft = '1.2em'; }
          list.appendChild(item);
          i++;
        }
        container.appendChild(list);
        continue;
      }
      para.push(line.trim());
      i++;
    }
    flush();
    return container;
  }

  // ── Local history: recent prompts per tool and recent results (chrome.storage.local only) ──
  var PROMPTS_KEY = 'sne_ai_recent_prompts';
  var HISTORY_KEY = 'sne_ai_history';
  var MAX_PROMPTS = 6, MAX_HISTORY = 25, MAX_HISTORY_TEXT = 20000;
  // A recent prompt is a short reusable request; pasted texts / long id lists are not remembered (and old ones hidden)
  var MAX_PROMPT_LEN = 300;
  function promptOk(p) { return typeof p === 'string' && p.trim().length > 0 && true; } /* no character cap: the whole text is kept: prompts of any length are remembered */
  /** One-line chip label: whitespace collapsed, ≤ 60 chars with "…" (the full text is the tooltip). */
  function chipLabel(text) { var t = String(text || '').replace(/\s+/g, ' ').trim(); return t.length > 60 ? t.slice(0, 57).trim() + '…' : t; } // cap-ok: one-line chip label only; the full prompt is the chip's title and what it sends

  function store() { return root.chrome && chrome.storage && chrome.storage.local ? chrome.storage.local : null; }

  function readKey(key) {
    var s = store();
    if (!s) { return Promise.resolve(null); }
    return new Promise(function (resolve) {
      try { s.get(key, function (d) { resolve(d && d[key]); }); } catch (e) { resolve(null); }
    });
  }

  function writeKey(key, value) {
    var s = store();
    if (!s) { return; }
    try { var o = {}; o[key] = value; s.set(o); } catch (e) { /* ignore */ }
  }

  function recentPrompts(tool) {
    return readKey(PROMPTS_KEY).then(function (all) { return (all && Array.isArray(all[tool])) ? all[tool].filter(promptOk) : []; });
  }

  function rememberPrompt(tool, prompt) {
    if (!tool || !prompt) { return; }
    readKey(PROMPTS_KEY).then(function (all) {
      all = all && typeof all === 'object' ? all : {};
      var list = (all[tool] || []).filter(function (p) { return p !== prompt && promptOk(p); });
      if (promptOk(prompt)) { list.unshift(prompt); }
      all[tool] = list.slice(0, MAX_PROMPTS);
      writeKey(PROMPTS_KEY, all);
    });
  }
  // ── ✨ "For this context": quick actions generated from the page + the card's content (task context-quick-actions) ──
  var SMART_KEY = 'sne_smart_chips', SMART_CACHE = 'sne-smart-chips-cache';
  var smartMem = {};
  function smartEnabled() { return readKey(SMART_KEY).then(function (v) { return v !== false; }); }
  function setSmartEnabled(on) { writeKey(SMART_KEY, !!on); }
  /** What the page shows: ServiceNow table / record / list filter from the URL and the form DOM (no network). */
  function pageContext(doc) {
    doc = doc || root.document;
    var out = {};
    try {
      var loc = root.location, m = /\/([a-z][a-z0-9_]*?)(_list)?\.do$/i.exec(loc.pathname);
      out.page = (doc && doc.title || '').slice(0, 200);
      out.host = loc.host;
      if (m) {
        out.table = m[1]; out.kind = m[2] ? 'list' : 'record';
        if (m[2]) { try { out.filter = new URLSearchParams(loc.search).get('sysparm_query') || ''; } catch (e) { out.filter = ''; } }
        else if (doc) {
          ['number', 'short_description', 'state', 'priority', 'category', 'name', 'assignment_group'].forEach(function (f) {
            var e = doc.getElementById(m[1] + '.' + f) || doc.getElementById('sys_readonly.' + m[1] + '.' + f) || doc.getElementById('sys_display.' + m[1] + '.' + f);
            if (e && e.value) { out[f] = String(e.value); }
          });
        }
      } else if (/^chrome-extension:/.test(loc.protocol)) { out.kind = 'extension page'; out.path = loc.pathname; }
    } catch (e) { /* no location */ }
    return out;
  }
  function hashKey(str) { var h = 0x811c9dc5; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36) + '.' + str.length.toString(36); }
  function smartCacheGet(k) {
    if (smartMem[k]) { return smartMem[k]; }
    try { var all = JSON.parse(root.sessionStorage.getItem(SMART_CACHE) || '{}'); return all[k] || null; } catch (e) { return null; }
  }
  function smartCacheSet(k, v) {
    smartMem[k] = v;
    try {
      var all = JSON.parse(root.sessionStorage.getItem(SMART_CACHE) || '{}'), keys = Object.keys(all);
      all[k] = v;
      if (keys.length > 120) { delete all[keys[0]]; }
      root.sessionStorage.setItem(SMART_CACHE, JSON.stringify(all));
    } catch (e) { /* storage full / not available */ }
  }
  /** → Promise<[{label, prompt}]> ; viaRun = through run() (Leak Guard warn asks). */
  function contextSuggestions(input, existing, viaRun) {
    var k = hashKey(input);
    var hit = smartCacheGet(k);
    if (hit) { return Promise.resolve(hit); }
    var q = 'Return 3-5 suggestions as JSON {"actions":[{"label","prompt"}]}.';
    var p = viaRun ? run('context-quick-actions', input, { question: q, leakLabel: 'the page context' }) : new Promise(function (resolve, reject) {
      try {
        chrome.runtime.sendMessage({ type: 'SNE_AI_TASK', payload: { task: 'context-quick-actions', input: input, question: q } }, function (r) {
          var err = chrome.runtime.lastError ? chrome.runtime.lastError.message : r && r.error;
          if (err || !r) { reject(new Error(err || 'No response')); return; }
          resolve(String(r.text || ''));
        });
      } catch (e) { reject(e); }
    });
    return p.then(function (t) {
      var j = extractJson(t) || {}, seen = {}, out = [];
      (existing || []).forEach(function (c) { seen[String(c).toLowerCase().trim()] = 1; });
      (Array.isArray(j) ? j : j.actions || j.suggestions || []).forEach(function (a) {
        if (out.length >= 5) { return; }
        if (typeof a === 'string') { a = { label: a, prompt: a }; }
        var label = chipLabel(a && (a.label || a.prompt) || ''), prompt = String(a && (a.prompt || a.label) || '').trim();
        if (label.length < 2 || !prompt || seen[label.toLowerCase()]) { return; }
        seen[label.toLowerCase()] = 1;
        out.push({ label: label, prompt: prompt });
      });
      smartCacheSet(k, out);
      return out;
    });
  }
  function leakFindings(text) {
    var g = guard();
    if (!g || !store()) { return Promise.resolve(false); }
    return readKey(g.STORAGE_KEY).then(function (cfg) { cfg = g.normalize(cfg); return cfg.mode === 'warn' && g.scan(String(text), cfg).length > 0; });
  }
  /** Input for context-quick-actions (pure): the tool, what it is for, the chips already shown, the page and its data. */
  function smartInput(o) {
    o = o || {};
    var page = o.page || pageContext(o.doc);
    var data = o.context;
    if (typeof data === 'function') { try { data = data(); } catch (e) { data = ''; } }
    if (data && typeof data === 'object') { try { data = JSON.stringify(data); } catch (e) { data = ''; } }
    if (data) { page = Object.assign({}, page, { extra: String(data) }); }
    var shown = typeof o.shown === 'function' ? o.shown() : o.shown;
    var val = function (v) { return typeof v === 'function' ? v() : v; };
    return JSON.stringify({ tool: String(val(o.tool) || ''), purpose: String(val(o.purpose) || ''), existingChips: (typeof o.existing === 'function' ? o.existing() : o.existing) || [],
      page: page, shown: String(shown || '').replace(/\s+/g, ' ').trim(), lastInput: String((typeof o.lastInput === 'function' ? o.lastInput() : o.lastInput) || '') });
  }
  var SR_CSS = '.sne-sr{display:flex;flex-wrap:wrap;gap:5px;align-items:center;margin-top:6px}.sne-sr:empty{display:none}' +
    '.sne-sr-h{font-size:11px;font-weight:600;color:#9d174d;margin-right:2px}' +
    '.sne-sr-c{font:inherit;font-size:11.5px;padding:2px 9px;border-radius:999px;border:1px solid rgba(226, 0, 116, .45);background:linear-gradient(135deg,#fff,#fff0f7);color:#9d174d;cursor:pointer;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.sne-sr-c:hover{background:#fce7f3}.sne-sr-ph{display:inline-block;height:18px;border-radius:999px;background:linear-gradient(90deg,#fde2ef,#fff5fa,#fde2ef);background-size:200% 100%;animation:sne-sr-p 1.2s infinite}' +
    '@keyframes sne-sr-p{to{background-position:-200% 0}}.sne-sr-x{font:inherit;font-size:11px;border:0;background:none;color:#7a4a63;cursor:pointer;padding:2px 4px}.sne-sr-x:hover{color:#9d174d}' +
    '.sne-sr-c{transition:background .15s ease,transform .15s ease,box-shadow .15s ease}.sne-sr-c:hover{transform:translateY(-1px);box-shadow:0 3px 10px -4px rgba(226, 0, 116, .35)}' +
    '@media (prefers-reduced-motion:reduce){.sne-sr-ph{animation:none}.sne-sr-c{transition:none}.sne-sr-c:hover{transform:none}}';
  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) { e.className = cls; } if (text != null) { e.textContent = text; } return e; }
  function smartCss(node) {
    var r = node.getRootNode ? node.getRootNode() : document, host = r && r.nodeType === 11 ? r : (document.head || document.documentElement);
    if (host.querySelector && host.querySelector('style[data-sne-smart-row]')) { return; }
    var s = document.createElement('style'); s.setAttribute('data-sne-smart-row', ''); s.textContent = SR_CSS; host.appendChild(s);
  }
  /**
   * "✨ For this context" row outside an AI card: suggestions from the page + its data (task context-quick-actions),
   * cached by input, Leak Guard warn → a consent chip first, ✕ = off everywhere (sne_smart_chips).
   * opts { tool, purpose, existing: [] | fn, context: fn → string | object, shown, lastInput, onPick(prompt, sg),
   *        label, input: fn → string (own input instead of smartInput), style: false (caller has the CSS), delay,
   *        when: fn → false = show nothing yet (e.g. no answer to follow up on) }
   * → { el, refresh(), destroy() }
   */
  function smartRow(container, opts) {
    opts = opts || {};
    var row = container, timer = null, alive = true, seq = 0;
    if (opts.style !== false) { smartCss(row); row.classList.add('sne-sr'); }
    var cls = function (a, b) { return opts.style === false ? b : a + ' ' + b; };
    function existing() { return (typeof opts.existing === 'function' ? opts.existing() : opts.existing) || []; }
    function inputText() { return opts.input ? opts.input() : smartInput({ tool: opts.tool, purpose: opts.purpose, existing: existing, context: opts.context, shown: opts.shown, lastInput: opts.lastInput }); }
    function paint(state, list) {
      row.textContent = '';
      if (state === 'none') { return; }
      row.appendChild(mk('span', cls('sne-sr-h', 'sh'), opts.label || '✨ For this context'));
      if (state === 'loading') { [70, 96, 58].forEach(function (w) { var ph = mk('span', cls('sne-sr-ph', 'ph')); ph.style.width = w + 'px'; row.appendChild(ph); }); }
      else if (state === 'consent') {
        var cb = mk('button', cls('sne-sr-c', 'chip smart-c'), '✨ Suggest for this context…'); cb.type = 'button';
        cb.title = 'Leak Guard found possibly sensitive data on this page — click to review and send it to your AI provider';
        cb.addEventListener('click', function () { load(true); });
        row.appendChild(cb);
      } else if (state === 'off') {
        row.textContent = '';
        var on = mk('button', cls('sne-sr-x', 'sx'), '✨ Context suggestions are off — turn on'); on.type = 'button';
        on.addEventListener('click', function () { setSmartEnabled(true); load(false); });
        row.appendChild(on);
        return;
      } else {
        (list || []).forEach(function (sg) {
          var b = mk('button', cls('sne-sr-c', 'chip smart-c'), sg.label); b.type = 'button';
          b.title = sg.prompt;
          b.addEventListener('click', function () { if (opts.onPick) { opts.onPick(sg.prompt, sg); } });
          row.appendChild(b);
        });
        if (!(list || []).length) { row.textContent = ''; return; }
      }
      var offB = mk('button', cls('sne-sr-x', 'sx'), '✕'); offB.type = 'button';
      offB.title = 'Turn context suggestions off (all AI panels)';
      offB.addEventListener('click', function () { setSmartEnabled(false); paint('off'); });
      row.appendChild(offB);
    }
    function load(viaRun) {
      if (!alive || !(root.chrome && chrome.runtime && chrome.runtime.sendMessage)) { return; }
      var my = ++seq, inp = inputText();
      (viaRun ? Promise.resolve(false) : leakFindings(inp)).then(function (warn) {
        if (my !== seq || !alive) { return; }
        if (warn && !smartCacheGet(hashKey(inp))) { paint('consent'); return; }
        paint('loading');
        contextSuggestions(inp, existing(), viaRun).then(function (list) { if (my === seq && alive) { paint('list', list); } },
          function (e) { if (my !== seq || !alive) { return; } if (e && e.cancelled) { paint('consent'); } else { paint('none'); } });
      });
    }
    function refresh() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (opts.when && !opts.when()) { seq++; paint('none'); return; }   // nothing to suggest for yet
        smartEnabled().then(function (onNow) { if (!alive) { return; } if (onNow) { load(false); } else { paint('off'); } });
      }, opts.delay != null ? opts.delay : 250);
    }
    refresh();
    return { el: row, refresh: refresh, destroy: function () { alive = false; clearTimeout(timer); row.textContent = ''; } };
  }

  function forgetPrompt(tool, prompt) {
    if (!tool) { return Promise.resolve(); }
    return readKey(PROMPTS_KEY).then(function (all) {
      all = all && typeof all === 'object' ? all : {};
      all[tool] = (all[tool] || []).filter(function (p) { return p !== prompt; });
      writeKey(PROMPTS_KEY, all);
    });
  }

  function history() { return readKey(HISTORY_KEY).then(function (h) { return Array.isArray(h) ? h : []; }); }

  function addHistory(entry) {
    if (!entry || !entry.text) { return; }
    history().then(function (list) {
      /* no character cap: the whole text is kept; MAX_HISTORY bounds the number of entries */
      list = list.filter(function (h) { return h.text !== entry.text; });
      list.unshift(entry);
      writeKey(HISTORY_KEY, list.slice(0, MAX_HISTORY));
    });
  }

  function clearHistory() { writeKey(HISTORY_KEY, []); }

  // ── Result card ──
  var CSS = [
    ':host{all:initial}',
    '.card{position:fixed;top:64px;right:24px;z-index:2147483646;width:min(520px,calc(100vw - 32px));max-height:min(78vh,760px);',
    'display:flex;flex-direction:column;font:13px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif;color:#2d0a1f;',
    'background:rgba(255,255,255,0.97);border:1px solid rgba(255, 182, 217, 0.55);border-radius:14px;',
    'box-shadow:0 16px 48px rgba(255, 20, 147, 0.22),0 2px 8px rgba(0,0,0,0.08);backdrop-filter:blur(14px);overflow:hidden}',
    '.hd{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:move;user-select:none;',
    'background:linear-gradient(135deg,rgba(255, 20, 147, 0.10),rgba(255, 105, 180, 0.06));border-bottom:1px solid rgba(255, 182, 217, 0.4)}',
    '.ttl{font-weight:700;font-size:14px;color:#c2185b;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.sub{font-weight:500;font-size:11px;color:#7a4966;margin-left:6px}',
    '.x{border:none;background:rgba(255, 182, 217, 0.25);color:#7a4966;border-radius:8px;width:26px;height:26px;cursor:pointer;font-size:16px;line-height:1}',
    '.x:hover{background:#ef4444;color:#fff}',
    '.hb{border:none;background:transparent;color:#7a4966;border-radius:8px;height:26px;padding:0 6px;cursor:pointer;font-size:13px}',
    '.hb:hover,.hb.on{background:rgba(255, 182, 217, 0.3);color:#c2185b}',
    // optional window controls (opts.windowControls): — minimise to the title bar, ⛶ full screen (header double-click too)
    '.wc{border:none;background:transparent;color:#7a4966;border-radius:8px;width:26px;height:26px;cursor:pointer;font-size:14px;line-height:1}',
    '.wc:hover{background:rgba(255, 182, 217, 0.3);color:#c2185b}',
    '.card.max{top:12px!important;left:12px!important;right:12px!important;bottom:12px!important;width:auto!important;max-width:none!important;max-height:none!important}',
    '.card.max .hd{cursor:default}',
    '.card.min{max-height:none;height:auto!important}',
    '.card.min>.ask,.card.min>.bd,.card.min>.note,.card.min>.ft{display:none!important}',
    // opts.mount: the card renders inside a container (a tab of the 🧾 Record panel); the container owns drag / close / Esc
    '.card.embed{position:relative!important;top:auto!important;right:auto!important;left:auto!important;bottom:auto!important;z-index:auto;',
    'width:auto!important;max-width:none!important;max-height:none!important;height:100%;border:none;border-radius:0;box-shadow:none;backdrop-filter:none;background:transparent}',
    '.card.embed>.hd{display:none}',
    '.chip.re{border-style:dashed}',
    '.hi{display:block;width:100%;text-align:left;font:inherit;border:1px solid rgba(255, 182, 217, 0.45);background:#fff;border-radius:10px;padding:6px 10px;margin:0 0 6px;cursor:pointer;color:#2d0a1f}',
    '.hi:hover{background:rgba(255, 240, 247, 1)}',
    '.hi b{color:#c2185b;font-weight:600}.hi small{display:block;color:#7a4966;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ask{display:flex;flex-direction:column;gap:6px;padding:10px 12px 0;flex:0 0 auto;max-height:42%;overflow:auto}',
    '.row{display:flex;gap:6px}',
    '.in{flex:1;min-width:0;font:inherit;padding:7px 12px;border-radius:999px;border:1px solid rgba(255, 182, 217, 0.6);background:#fff;color:#2d0a1f;outline:none}',
    'textarea.in{border-radius:10px;resize:vertical;min-height:54px}',
    '.in:focus{border-color:#ff1493;box-shadow:0 0 0 3px rgba(255, 20, 147, 0.15)}',
    '.chips{display:flex;flex-wrap:wrap;gap:5px;max-height:92px;overflow-y:auto}',
    '.chips.smart{align-items:center;margin-top:2px}.chips.smart:empty{display:none}.chips.smart .sh{font-size:10.5px;font-weight:700;color:#c2185b;white-space:nowrap}',
    '.chip.smart-c{border-style:dashed;border-color:rgba(255, 20, 147, 0.45);background:rgba(255, 20, 147, 0.06)}',
    '.chips.smart .ph{display:inline-block;height:20px;border-radius:999px;background:linear-gradient(90deg,rgba(255, 20, 147, 0.06),rgba(255, 20, 147, 0.18),rgba(255, 20, 147, 0.06));background-size:200% 100%;animation:sne-sm 1.2s linear infinite}',
    '@keyframes sne-sm{from{background-position:200% 0}to{background-position:-200% 0}}',
    '.chips.smart .sx{border:none;background:transparent;color:#7a4a63;cursor:pointer;font:inherit;font-size:11px;padding:2px 4px;margin-left:auto}.chips.smart .sx:hover{color:#c2185b}',
    '.chip{font:inherit;font-size:11px;padding:3px 9px;border-radius:999px;border:1px solid rgba(255, 182, 217, 0.6);background:rgba(255, 240, 247, 0.9);color:#c2185b;cursor:pointer;',
    'max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:inline-flex;align-items:center;gap:4px}',
    '.chip.re{max-width:260px}.chip .lbl{overflow:hidden;text-overflow:ellipsis}',
    '.chip .rm{flex:0 0 auto;border-radius:50%;width:14px;height:14px;line-height:13px;text-align:center;font-size:11px;opacity:.55}',
    '.chip .rm:hover{opacity:1;background:rgba(239,68,68,0.15);color:#b91c1c}',
    '.chip:hover{background:rgba(255, 20, 147, 0.12)}',
    '.bd{flex:1;min-height:0;overflow:auto;padding:10px 14px}',
    '.bd:empty{display:none}',
    '.bd h2,.bd h3,.bd h4,.bd h5{font-size:13.5px;color:#c2185b;margin:.8em 0 .35em}',
    '.bd p{margin:.45em 0}.bd ul,.bd ol{margin:.4em 0;padding-left:1.4em}.bd li{margin:.15em 0}',
    '.bd code{font:12px/1.45 Consolas,"Cascadia Code",monospace;background:rgba(255, 20, 147, 0.08);color:#9d174d;padding:0 4px;border-radius:4px}',
    '.bd pre{background:#fff7fb;border:1px solid rgba(255, 182, 217, 0.5);padding:8px 10px;border-radius:8px;overflow:auto;max-height:46vh}',
    '.bd pre code{background:none;padding:0;color:#2d0a1f;white-space:pre}',
    '.bd blockquote{margin:.4em 0;padding:2px 10px;border-left:3px solid #ff69b4;color:#7a4966}',
    '.bd table{border-collapse:collapse;margin:.4em 0;font-size:12px}.bd th,.bd td{border:1px solid rgba(255, 182, 217, 0.6);padding:3px 7px;text-align:left}',
    '.bd th{background:rgba(255, 20, 147, 0.06)}.bd a{color:#c2185b}',
    '.bd hr{border:none;border-top:1px solid rgba(255, 182, 217, 0.5)}',
    '.load{color:#7a4966;font-style:italic;display:flex;align-items:center;gap:8px}',
    '.load::before{content:"";width:11px;height:11px;border-radius:50%;border:2px solid rgba(255, 105, 180, 0.35);border-top-color:#ff1493;animation:sp .8s linear infinite}',
    '@keyframes sp{to{transform:rotate(360deg)}}',
    '.err{color:#b91c1c;background:rgba(239,68,68,0.08);border-radius:8px;padding:6px 10px}',
    '.note{font-size:11px;color:#7a4966;padding:0 14px 8px}',
    '.note:empty{display:none}',
    '.ft{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;padding:8px 12px;border-top:1px solid rgba(255, 182, 217, 0.4)}',
    '.ft:empty{display:none}',
    '.btn{font:inherit;font-size:12px;font-weight:600;padding:5px 12px;border-radius:999px;border:1px solid rgba(255, 182, 217, 0.6);background:#fff;color:#c2185b;cursor:pointer}',
    '.btn:hover{background:rgba(255, 240, 247, 1)}',
    '.btn.pri{background:linear-gradient(135deg,#ff1493,#ff69b4);color:#fff;border-color:transparent}',
    '.btn.pri:hover{background:linear-gradient(135deg,#db2777,#ff1493)}',
    '.btn:disabled{opacity:.55;cursor:progress}',
    '.codewrap{position:relative}',
    '.snip{position:absolute;top:6px;right:6px;font:inherit;font-size:12px;padding:2px 7px;border-radius:999px;border:1px solid rgba(255, 182, 217, 0.7);',
    'background:rgba(255,255,255,0.92);color:#c2185b;cursor:pointer;opacity:.85}',
    '.snip:hover{opacity:1;background:#fdf2f8}',
    // ── premium layer (v27.1): frosted glass, pink header, soft depth, gentle motion ──
    '.card{background:linear-gradient(165deg,rgba(255,255,255,0.90),rgba(255, 245, 250, 0.86));border:1px solid rgba(255,255,255,0.75);',
    'box-shadow:0 1px 0 rgba(255,255,255,0.9) inset,0 0 0 1px rgba(226, 0, 116, 0.10),0 24px 64px -12px rgba(226, 0, 116, 0.38),0 8px 20px -8px rgba(40, 0, 21, 0.18);',
    '-webkit-backdrop-filter:blur(22px) saturate(1.6);backdrop-filter:blur(22px) saturate(1.6);animation:sne-card-in .26s cubic-bezier(.2,.8,.2,1) backwards;',
    'transition:box-shadow .2s ease}',
    '.card.embed{animation:none}',
    '@keyframes sne-card-in{from{opacity:0;transform:translateY(8px) scale(.975)}to{opacity:1;transform:none}}',
    '.hd{position:relative;background:linear-gradient(120deg,#e20074 0%,#e42889 55%,#e20074 100%);border-bottom:1px solid rgba(255,255,255,0.12);padding:11px 12px}',
    '.hd::after{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:linear-gradient(90deg,transparent,rgba(245, 140, 195, 0.7),transparent);pointer-events:none}',
    '.hd .ttl{color:#fff;letter-spacing:.1px;text-shadow:0 1px 1px rgba(40, 0, 21, 0.35)}',
    '.hd .sub{color:#ffe1f0}',
    '.hd .x,.hd .hb,.hd .wc{background:rgba(255,255,255,0.12);color:#fff;transition:background .15s ease,transform .15s ease}',
    '.hd .hb:hover,.hd .hb.on,.hd .wc:hover{background:rgba(255,255,255,0.24);color:#fff}',
    '.hd .x:hover{background:#ef4444;color:#fff;transform:rotate(90deg)}',
    '.bd pre{background:linear-gradient(180deg,#fff9fc,#fff4f9);box-shadow:0 1px 0 rgba(255,255,255,0.8) inset}',
    '.bd h2,.bd h3,.bd h4,.bd h5{color:#e20074}',
    '.chip,.btn,.hi,.in{transition:background .15s ease,border-color .15s ease,box-shadow .15s ease,transform .15s ease,color .15s ease}',
    '.chip:hover{border-color:rgba(226, 0, 116, 0.45);transform:translateY(-1px);box-shadow:0 3px 10px -4px rgba(226, 0, 116, 0.35)}',
    '.hi:hover{border-color:rgba(226, 0, 116, 0.35);box-shadow:0 4px 12px -6px rgba(226, 0, 116, 0.35)}',
    '.btn:hover:not(:disabled){transform:translateY(-1px);box-shadow:0 4px 12px -6px rgba(226, 0, 116, 0.45)}',
    '.btn.pri{position:relative;overflow:hidden;background:linear-gradient(135deg,#e20074,#e20074);box-shadow:0 4px 14px -6px rgba(226, 0, 116, 0.6)}',
    '.btn.pri:hover:not(:disabled){background:linear-gradient(135deg,#e20074,#dd6fa8)}',
    '.btn.pri::after{content:"";position:absolute;top:0;bottom:0;left:-60%;width:40%;transform:skewX(-20deg);',
    'background:linear-gradient(90deg,transparent,rgba(255,255,255,0.35),transparent);transition:left .55s ease;pointer-events:none}',
    '.btn.pri:hover::after{left:120%}',
    '.load{color:#7a4966;background:linear-gradient(90deg,rgba(226, 0, 116, 0.04),rgba(226, 0, 116, 0.10),rgba(226, 0, 116, 0.04));background-size:200% 100%;',
    'border-radius:8px;padding:6px 10px;animation:sne-sm 1.6s linear infinite}',
    '.chips.smart .sx{color:#7a4a63}',
    '.ft{background:linear-gradient(180deg,rgba(255,255,255,0),rgba(255, 240, 247, 0.55))}',
    '.bd>*{animation:sne-fade-up .22s ease backwards}',
    '@keyframes sne-fade-up{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}',
    '.in:focus{border-color:#e20074;box-shadow:0 0 0 3px rgba(226, 0, 116, 0.22)}',
    ':focus-visible{outline:2px solid #e20074;outline-offset:2px}',
    // ── polish v2: deeper primary gradient, readable header controls, tidy scroll areas, accessible states ──
    '.card{border-radius:16px;color:#2a0718}',
    '.hd{gap:6px;min-height:44px;box-sizing:border-box;box-shadow:0 1px 0 rgba(255,255,255,0.18) inset}',
    '.hd .ttl{font-size:14px;font-weight:700}',
    '.hd .x,.hd .hb,.hd .wc{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:28px;border-radius:9px;border:1px solid rgba(255,255,255,0.16)}',
    '.hd .hb{padding:0 8px;font-weight:600;font-size:12px}',
    '.hd .x:active,.hd .hb:active,.hd .wc:active{transform:scale(.94)}',
    '.hd :focus-visible{outline:2px solid #fff;outline-offset:1px;box-shadow:0 0 0 4px rgba(40, 0, 21, 0.35)}',
    '.ask{padding:12px 14px 2px;gap:8px}',
    '.in{padding:8px 13px;border-color:rgba(226, 0, 116, 0.22);background:rgba(255,255,255,0.96);box-shadow:0 1px 2px rgba(40, 0, 21, 0.05) inset}',
    '.in::placeholder{color:#9a6a84}',
    '.in:hover:not(:focus){border-color:rgba(226, 0, 116, 0.40)}',
    '.chip{font-weight:500;padding:4px 10px;border-color:rgba(226, 0, 116, 0.22);background:rgba(255, 240, 247, 0.95);color:#b0005b}',
    '.chip:active{transform:translateY(0) scale(.97)}',
    '.chip:focus-visible,.btn:focus-visible,.hi:focus-visible{outline:2px solid #e20074;outline-offset:2px;box-shadow:0 0 0 5px rgba(226, 0, 116, 0.15)}',
    '.bd{padding:12px 16px;line-height:1.6}',
    '.bd h2,.bd h3,.bd h4,.bd h5{display:flex;align-items:center;gap:6px;font-weight:700;letter-spacing:.1px}',
    '.bd h2::before,.bd h3::before,.bd h4::before{content:"";flex:0 0 auto;width:4px;height:1em;border-radius:3px;background:linear-gradient(180deg,#e20074,#f58cc3)}',
    '.bd a{color:#b0005b;text-decoration-color:rgba(226, 0, 116, 0.35);text-underline-offset:2px}.bd a:hover{text-decoration-color:currentColor}',
    '.bd pre{border-radius:10px;border-color:rgba(226, 0, 116, 0.16)}',
    '.bd th{background:rgba(226, 0, 116, 0.07);color:#7a0040}.bd table{border-radius:8px;overflow:hidden}',
    '.bd tr:nth-child(even) td{background:rgba(255, 240, 247, 0.5)}',
    '.bd blockquote{border-left-color:#e20074;background:rgba(255, 240, 247, 0.6);border-radius:0 8px 8px 0;padding:6px 12px}',
    '.err{border:1px solid rgba(239,68,68,0.25);border-left:3px solid #dc2626;padding:8px 12px}',
    '.note{padding:2px 16px 10px;color:#6b3a55}',
    '.ft{gap:8px;padding:10px 14px;border-top-color:rgba(226, 0, 116, 0.12)}',
    '.btn{padding:6px 14px;border-color:rgba(226, 0, 116, 0.25);color:#b0005b;background:rgba(255,255,255,0.95)}',
    '.btn:hover:not(:disabled){background:#fff0f7;border-color:rgba(226, 0, 116, 0.45)}',
    '.btn:active:not(:disabled){transform:translateY(0) scale(.97)}',
    '.btn.pri{background:linear-gradient(135deg,#e20074,#b0005b);border-color:transparent;color:#fff}',
    '.btn.pri:hover:not(:disabled){background:linear-gradient(135deg,#f0198a,#c2005f)}',
    '.hi{border-color:rgba(226, 0, 116, 0.18);padding:8px 12px}',
    '.bd,.ask,.chips{scrollbar-width:thin;scrollbar-color:rgba(226, 0, 116, 0.35) transparent}',
    '@media (prefers-contrast:more){.card{background:#fff;border:2px solid #7a0040;-webkit-backdrop-filter:none;backdrop-filter:none}',
    '.hd{background:#7a0040}.chip,.btn,.in,.hi{border-color:#7a0040;color:#4a0027}.btn.pri{background:#7a0040;color:#fff}.note,.load{color:#3b0a24}}',
    '@media (forced-colors:active){.card{border:1px solid CanvasText;background:Canvas;box-shadow:none}.hd{background:Canvas;border-bottom:1px solid CanvasText}',
    '.hd .ttl,.hd .sub,.hd .x,.hd .hb,.hd .wc{color:CanvasText;text-shadow:none}.btn,.chip,.in,.hi{border:1px solid ButtonText}',
    '.btn.pri{background:Highlight;color:HighlightText}.btn.pri::after,.hd::after,.bd h2::before,.bd h3::before,.bd h4::before{display:none}:focus-visible{outline:2px solid Highlight}}',
    '@media (prefers-reduced-motion:reduce){.card,.bd>*,.load,.chips.smart .ph{animation:none!important}',
    '.chip,.btn,.hi,.in,.hd .x,.btn.pri::after{transition:none!important}.chip:hover,.btn:hover:not(:disabled),.hd .x:hover{transform:none!important}}',
    // ── macOS window look: a frosted pink / white title bar with traffic lights (close · minimise · full screen) ──
    '.hd{background:linear-gradient(180deg,rgba(255,255,255,0.97),rgba(246,244,247,0.95));color:#1d1d1f;border-bottom:1px solid rgba(0,0,0,0.08);min-height:36px;padding:6px 10px;gap:8px;box-shadow:0 1px 0 rgba(255,255,255,0.9) inset;-webkit-backdrop-filter:saturate(1.6) blur(18px);backdrop-filter:saturate(1.6) blur(18px)}',
    '.hd::after{left:12%;right:12%;background:linear-gradient(90deg,transparent,rgba(226, 0, 116, 0.45),transparent)}',
    '.hd .ttl{flex:1;text-align:center;color:#3a3a3c;text-shadow:none;font:600 13px/1.25 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",system-ui,sans-serif;letter-spacing:-.005em}',
    '.hd .sub{color:#6e6e73;font-weight:500}',
    '.hd .hb,.hd .wc{background:transparent;border-color:transparent;color:#48484a;min-width:24px;height:24px;border-radius:6px;text-shadow:none}',
    '.hd .hb:hover,.hd .wc:hover{background:rgba(0,0,0,0.06);color:#1d1d1f}.hd .hb.on{background:rgba(226, 0, 116, 0.10);color:#b0005b}.hd :focus-visible{outline:2px solid #e20074;outline-offset:1px;box-shadow:none}',
    '.hd [data-sne-mac-hidden]{display:none!important}',
    '.lights{display:flex;align-items:center;gap:8px;flex:0 0 auto;padding-right:4px}',
    '.ml{flex:none;width:12px;height:12px;padding:0;margin:0;border-radius:50%;box-sizing:border-box;border:.5px solid rgba(0,0,0,0.2);display:inline-grid;place-items:center;cursor:pointer;',
    'color:rgba(0,0,0,0.55);font:700 9px/1 -apple-system,"Segoe UI",system-ui,sans-serif;box-shadow:inset 0 1px 1px rgba(255,255,255,0.45),inset 0 -1px 1px rgba(0,0,0,0.08);transition:transform .12s ease,filter .12s ease}',
    '.ml.c{background:#ff5f57;border-color:#e0443e}.ml.m{background:#febc2e;border-color:#dea123}.ml.z{background:#28c840;border-color:#1aab29}',
    '.ml[aria-hidden="true"]{cursor:default}.ml::after{display:none}',
    '.lights:hover .ml:not([aria-hidden="true"])::after,.lights:focus-within .ml:not([aria-hidden="true"])::after{display:block}',
    '.ml.c::after{content:"×";font-size:11px;margin-top:-1px}.ml.m::after{content:"−"}.ml.z::after{content:"+";font-size:10px}',
    '.ml:not([aria-hidden="true"]):hover{transform:scale(1.1)}.ml:not([aria-hidden="true"]):active{filter:brightness(.82)}',
    '.hd .ml:focus-visible{outline:none;box-shadow:0 0 0 2px #fff,0 0 0 4px #e20074}',
    '.card.max .ml.z{filter:brightness(.88)}',
    '@media (prefers-contrast:more){.hd{background:#fff;border-bottom:2px solid #7a0040}.hd .ttl{color:#2a0718}.hd .hb,.hd .wc{color:#4a0027}.ml{border-color:rgba(0,0,0,0.6)}}',
    '@media (forced-colors:active){.ml{forced-color-adjust:none;border:1px solid CanvasText}.hd .ml:focus-visible{outline:2px solid Highlight;box-shadow:none}}',
    '@media (prefers-reduced-motion:reduce){.ml,.ml:hover{transition:none!important;transform:none!important}}'
  ].join('');

  function card(opts) {
    opts = opts || {};
    var doc = opts.document || document;
    var host = doc.createElement('div');
    host.setAttribute('data-sne-ai-card', '');
    var shadow = host.attachShadow({ mode: 'open' });
    var style = doc.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);

    function mk(tag, cls, text) {
      var e = doc.createElement(tag);
      if (cls) { e.className = cls; }
      if (text != null) { e.textContent = text; }
      return e;
    }

    var box = mk('div', 'card');
    var hd = mk('div', 'hd');
    var ttl = mk('div', 'ttl', opts.title || '✨ AI');
    if (opts.subtitle) { ttl.appendChild(mk('span', 'sub', opts.subtitle)); }
    var x = mk('button', 'x', '×');
    x.title = 'Close (Esc)';
    var hb = mk('button', 'hb', '🕘');
    hb.title = 'Recent AI results (kept in this browser only)';
    hd.appendChild(ttl);
    if (opts.history !== false && store()) { hd.appendChild(hb); }
    var minB = null, maxB = null;
    if (opts.windowControls) {
      minB = mk('button', 'wc', '—'); minB.type = 'button'; minB.title = 'Minimise to the title bar';
      maxB = mk('button', 'wc', '⛶'); maxB.type = 'button'; maxB.title = 'Full screen (or double-click the title bar)';
      hd.appendChild(minB); hd.appendChild(maxB);
    }
    // ⧉ pop out into its own window (shared/sne-popout.js, Document Picture-in-Picture)
    var popB = null;
    if (!opts.mount && opts.popout !== false && root.SNEPopout && root.SNEPopout.supported()) {
      popB = root.SNEPopout.button({ doc: doc, className: 'wc', host: host, box: box, root: shadow,
        title: (opts.title || '✨ AI') + (opts.subtitle ? ' — ' + opts.subtitle : '') });
      hd.appendChild(popB);
    }
    hd.appendChild(x);
    // macOS traffic lights (left of the title): red = close, yellow = minimise to the title bar, green = full screen
    // (toggles). They work on every card; the — / ⛶ / × buttons above stay in the DOM (hidden) for keyboard shortcuts / tests.
    var lights = mk('div', 'lights');
    var dots = {};
    [['c', 'Close'], ['m', 'Minimise'], ['z', 'Maximise']].forEach(function (d) {
      var dot = mk('button', 'ml ' + d[0]);
      dot.type = 'button'; dot.title = d[1]; dot.setAttribute('aria-label', d[1]);
      if (d[0] !== 'c') { dot.setAttribute('aria-pressed', 'false'); }
      dot.addEventListener('click', function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        if (d[0] === 'c') { api.close(); } else if (d[0] === 'm') { setMin(!box.classList.contains('min')); } else { setMax(!box.classList.contains('max')); }
      });
      dot.addEventListener('dblclick', function (e) { if (e && e.stopPropagation) { e.stopPropagation(); } });
      dots[d[0]] = dot;
      lights.appendChild(dot);
    });
    [x, minB, maxB].forEach(function (b) { if (b) { b.setAttribute('data-sne-mac-hidden', ''); } });
    function syncLights() {
      var mx = box.classList.contains('max'), mn = box.classList.contains('min');
      dots.z.setAttribute('aria-pressed', mx ? 'true' : 'false');
      dots.z.setAttribute('aria-label', mx ? 'Restore' : 'Maximise'); dots.z.title = mx ? 'Restore (Esc)' : 'Maximise (or double-click the title bar)';
      dots.m.setAttribute('aria-pressed', mn ? 'true' : 'false');
      dots.m.setAttribute('aria-label', mn ? 'Restore' : 'Minimise'); dots.m.title = mn ? 'Show the card again' : 'Minimise to the title bar';
    }
    hd.insertBefore(lights, ttl);
    var askBox = mk('div', 'ask');
    askBox.style.display = 'none';
    var bd = mk('div', 'bd');
    var note = mk('div', 'note', opts.note || '');
    var ft = mk('div', 'ft');
    box.appendChild(hd);
    box.appendChild(askBox);
    box.appendChild(bd);
    box.appendChild(note);
    box.appendChild(ft);
    shadow.appendChild(box);
    var mount = opts.mount && opts.mount.appendChild ? opts.mount : null;
    if (mount) {
      box.classList.add('embed');
      host.setAttribute('data-sne-ai-card-embedded', '');
      host.style.display = 'block';
      host.style.height = '100%';
      mount.appendChild(host);
    } else {
      (doc.body || doc.documentElement).appendChild(host);
    }

    var closeFns = [];
    // ⬇ PNG / ⬇ SVG / 📋 under every picture the card body draws (charts, diagrams in answers) — shared/sne-image-save.js;
    // icons, buttons and the traffic lights are skipped by the helper; nothing changes when it isn't loaded
    var imgSave = null;
    if (root.SNEImageSave && root.SNEImageSave.attachAll && opts.imageSave !== false) {
      try {
        imgSave = root.SNEImageSave.attachAll(bd, { name: String(opts.title || 'AI picture').replace(/^[^\w]+/, '') || 'AI picture', watch: true });
        closeFns.push(function () { if (imgSave) { imgSave.stop(); } });
      } catch (e) { imgSave = null; }
    }
    var lastText = '';
    var lastKind = '';   // 'markdown' | 'code' | '' — ✍ Humanise is offered for Markdown (prose) answers only
    var api;

    function onKey(e) {
      if (e.key !== 'Escape' || !host.isConnected || fromDictation(e)) { return; }
      e.stopPropagation();
      // Esc restores a full-screen / minimised card first, then closes it
      if (box.classList.contains('max') || box.classList.contains('min')) { setMax(false); setMin(false); return; }
      api.close();
    }
    if (!mount) { doc.addEventListener('keydown', onKey, true); }
    x.addEventListener('click', function () { api.close(); });
    var restoreBox = null;
    function setMax(on) {
      on = !!on;
      if (on === box.classList.contains('max')) { return; }
      if (on) { setMin(false); restoreBox = { left: box.style.left, top: box.style.top, right: box.style.right }; }
      box.classList.toggle('max', on);
      if (!on && restoreBox) { box.style.left = restoreBox.left; box.style.top = restoreBox.top; box.style.right = restoreBox.right; }
      if (maxB) {
        maxB.textContent = on ? '🗗' : '⛶';
        maxB.title = on ? 'Restore the size (Esc)' : 'Full screen (or double-click the title bar)';
      }
      syncLights();
    }
    function setMin(on) {
      on = !!on;
      if (on) { setMax(false); }
      box.classList.toggle('min', on);
      if (minB) {
        minB.textContent = on ? '▢' : '—';
        minB.title = on ? 'Show the card again' : 'Minimise to the title bar';
      }
      syncLights();
    }
    if (maxB) {
      maxB.addEventListener('click', function (e) { e.stopPropagation(); setMax(!box.classList.contains('max')); });
      minB.addEventListener('click', function (e) { e.stopPropagation(); setMin(!box.classList.contains('min')); });
    }
    // double-click on the title bar = maximise / restore (macOS); not on its buttons
    hd.addEventListener('dblclick', function (e) {
      if (mount || e.target === x || e.target === hb || e.target === minB || e.target === maxB || e.target === popB || (e.target && e.target.parentNode === lights)) { return; }
      setMax(!box.classList.contains('max'));
    });

    // Drag by the header
    hd.addEventListener('mousedown', function (e) {
      if (e.target === x || e.target === hb || e.target === minB || e.target === maxB || box.classList.contains('max')) { return; }
      if (e.target && e.target.parentNode === lights) { return; } // a traffic light, not a drag
      var r = box.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      function mv(ev) {
        box.style.left = Math.max(0, ev.clientX - dx) + 'px';
        box.style.top = Math.max(0, ev.clientY - dy) + 'px';
        box.style.right = 'auto';
      }
      function up() { doc.removeEventListener('mousemove', mv); doc.removeEventListener('mouseup', up); }
      doc.addEventListener('mousemove', mv);
      doc.addEventListener('mouseup', up);
      e.preventDefault();
    });

    function copy(text) {
      var p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject();
      return p.catch(function () {
        var ta = doc.createElement('textarea');
        ta.value = text;
        doc.body.appendChild(ta);
        ta.select();
        try { doc.execCommand('copy'); } catch (e) { /* ignore */ }
        ta.remove();
      });
    }

    var toolKey = opts.historyKey || opts.title || 'ai';
    var recordTimer = null;
    function record(kind) {
      if (opts.history === false) { return; }
      clearTimeout(recordTimer);
      recordTimer = setTimeout(function () {
        var loc = doc.defaultView && doc.defaultView.location;
        addHistory({ title: opts.title || '✨ AI', subtitle: opts.subtitle || '', kind: kind, text: lastText,
          at: Date.now(), page: loc ? String(loc.origin || '') + String(loc.pathname || '') : '' });
      }, 400);
    }

    // History view: replaces the body until "← Back"
    var saved = null;
    function showHistory() {
      if (saved) { restoreBody(); return; }
      saved = { body: Array.prototype.slice.call(bd.childNodes), ft: Array.prototype.slice.call(ft.childNodes), ask: askBox.style.display };
      askBox.style.display = 'none';
      hb.classList.add('on');
      renderHistory();
    }
    function renderHistory() {
      bd.textContent = ''; ft.textContent = '';
      bd.appendChild(mk('div', 'load', 'Loading recent results…'));
      history().then(function (list) {
        if (!saved) { return; }
        bd.textContent = '';
        if (!list.length) { bd.appendChild(mk('p', null, 'No AI results yet. Results are kept in this browser only.')); }
        list.forEach(function (h) {
          var item = mk('button', 'hi');
          item.appendChild(mk('b', null, h.title + (h.subtitle ? ' · ' + h.subtitle : '')));
          item.appendChild(mk('small', null, new Date(h.at).toLocaleString() + (h.page ? ' · ' + h.page : '') + ' — ' +
            String(h.text).replace(/\s+/g, ' ')));
          item.addEventListener('click', function () {
            bd.textContent = '';
            if (h.kind === 'code') {
              var pre = mk('pre'), c = mk('code');
              c.textContent = h.text;
              pre.appendChild(c);
              bd.appendChild(pre);
            } else { renderMarkdown(h.text, bd); }
            setFt([{ label: '← Back', onClick: renderHistory }, { label: 'Copy', copy: h.text }]);
          });
          bd.appendChild(item);
        });
        setFt([{ label: '← Back', primary: true, onClick: restoreBody }].concat(list.length ? [{ label: 'Clear history', onClick: function () {
          clearHistory(); bd.textContent = ''; bd.appendChild(mk('p', null, 'History cleared.'));
        } }] : []));
      });
    }
    // A new result while the history is open: drop the saved view and show the result
    function leaveHistory() {
      if (!saved) { return; }
      askBox.style.display = saved.ask;
      saved = null;
      hb.classList.remove('on');
    }
    function restoreBody() {
      if (!saved) { return; }
      bd.textContent = ''; ft.textContent = '';
      saved.body.forEach(function (n) { bd.appendChild(n); });
      saved.ft.forEach(function (n) { ft.appendChild(n); });
      askBox.style.display = saved.ask;
      saved = null;
      hb.classList.remove('on');
    }
    hb.addEventListener('click', showHistory);

    function setFt(list) {
      ft.textContent = '';
      (list || []).forEach(function (a) {
        var b = mk('button', 'btn' + (a.primary ? ' pri' : ''), a.label);
        if (a.title) { b.title = a.title; }
        b.addEventListener('click', function () {
          if (a.copy != null) {
            copy(typeof a.copy === 'function' ? a.copy() : a.copy || lastText).then(function () {
              var t = b.textContent;
              b.textContent = '✓ Copied';
              setTimeout(function () { b.textContent = t; }, 1200);
            });
            return;
          }
          if (a.onClick) { a.onClick(b); }
        });
        ft.appendChild(b);
      });
    }

    /**
     * ✍ Humanise: rewrites the shown prose answer with the task humanize-text (facts, code, numbers and names kept;
     * background/tasks/humanize-tasks.js); ↶ Original switches back. Only for Markdown views (opts.humanize === false: off).
     */
    function humaniseAction() {
      var original = null, humanised = null;
      return { label: '✍ Humanise', title: 'Rewrite this answer so it reads like a person wrote it (facts, code and names stay exactly)', onClick: function (b) {
        if (lastKind !== 'markdown') { return; }
        if (original != null && lastText === humanised) {   // ↶ back to the original
          api.markdown(original);
          b.textContent = '✍ Humanise';
          return;
        }
        if (original != null && lastText === original && humanised != null) { api.markdown(humanised); b.textContent = '↶ Original'; return; }
        var src = lastText;
        b.disabled = true;
        b.textContent = '✍ Humanising…';
        run('humanize-text', src, { leakLabel: opts.title || 'this answer' }).then(function (text) {
          b.disabled = false;
          if (!host.isConnected || lastText !== src || !String(text || '').trim()) { b.textContent = '✍ Humanise'; return; }
          original = src;
          humanised = String(text);
          api.markdown(humanised);
          b.textContent = '↶ Original';
        }, function (e) {
          b.disabled = false;
          b.textContent = '✍ Humanise';
          if (!(e && e.cancelled)) { note.textContent = 'Humanise failed: ' + ((e && e.message) || e); }
        });
      } };
    }

    api = {
      host: host,
      root: shadow,
      body: bd,
      get text() { return lastText; },
      loading: function (msg) { leaveHistory(); bd.textContent = ''; bd.appendChild(mk('div', 'load', msg || 'Asking the AI…')); ft.textContent = ''; return api; },
      markdown: function (text) {
        leaveHistory();
        lastText = String(text || '');
        lastKind = 'markdown';
        bd.textContent = '';
        renderMarkdown(lastText || '_The AI returned an empty answer._', bd);
        record('markdown');
        return api;
      },
      code: function (text, lang) {
        leaveHistory();
        lastText = String(text || '');
        lastKind = 'code';
        bd.textContent = '';
        var pre = mk('pre'), c = mk('code');
        c.textContent = lastText;
        pre.appendChild(c);
        // ⭐ Save as snippet (opts.snippet === false turns it off for non-code results)
        if (opts.snippet !== false && lastText.trim()) {
          var wrapC = mk('div', 'codewrap');
          wrapC.appendChild(pre);
          var codeNow = lastText;
          wrapC.appendChild(snippetButton(doc, function () { return codeNow; }, { language: lang || opts.language, scope: opts.snippetScope, className: 'snip' }));
          bd.appendChild(wrapC);
        } else {
          bd.appendChild(pre);
        }
        record('code');
        return api;
      },
      error: function (msg) { leaveHistory(); bd.textContent = ''; bd.appendChild(mk('div', 'err', String(msg || 'Something went wrong'))); return api; },
      note: function (text) { note.textContent = text || ''; return api; },
      clear: function () { leaveHistory(); bd.textContent = ''; ft.textContent = ''; return api; },
      /** Store the current text in the AI history (for cards that render results themselves). */
      record: function (kind) { record(kind || 'code'); return api; },
      copy: copy,
      ask: function (o) {
        o = o || {};
        askBox.textContent = '';
        askBox.style.display = '';
        return new Promise(function (resolve) {
          var row = mk('div', 'row');
          var input = mk(o.multiline ? 'textarea' : 'input', 'in');
          input.placeholder = o.placeholder || 'Describe what you want…';
          input.value = o.value || '';
          var go = mk('button', 'btn pri', o.submit || '✨ Ask');
          row.appendChild(input);
          row.appendChild(go);
          askBox.appendChild(row);
          // 🎙 speak the question (opts.dictate === false / o.dictate === false: off)
          if (opts.dictate !== false && o.dictate !== false) { dictate(input, { before: go, root: shadow, className: 'ask-mic' }); }
          var chips = mk('div', 'chips');
          function addChip(text, recent) {
            var b = mk('button', 'chip' + (recent ? ' re' : ''));
            b.appendChild(mk('span', 'lbl', (recent ? '↺ ' : '') + chipLabel(text)));
            b.title = (recent ? 'Recent prompt: ' : '') + String(text);
            b.addEventListener('click', function () { input.value = text; input.focus(); });
            if (recent) {
              var rm = mk('span', 'rm', '×');
              rm.title = 'Forget this prompt';
              rm.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); forgetPrompt(promptKey, text); b.remove(); });
              b.appendChild(rm);
            }
            chips.appendChild(b);
          }
          (o.chips || []).forEach(function (c) { addChip(c, false); });
          if (chips.childNodes.length) { askBox.appendChild(chips); }
          // Recent prompts for this tool (kept locally), shown after the built-in chips
          var promptKey = o.historyKey || toolKey;
          if (opts.history !== false && o.recent !== false) {
            recentPrompts(promptKey).then(function (list) {
              var shown = 0;
              list.forEach(function (p) {
                if (shown >= 3 || (o.chips || []).indexOf(p) >= 0) { return; }
                addChip(p, true);
                shown++;
              });
              if (shown && !chips.parentNode) { askBox.appendChild(chips); }
            });
          }
          // ✨ For this context: suggestions generated from the page + what the card shows now (o.smart === false: off)
          if (o.smart !== false && opts.smart !== false && root.chrome && chrome.runtime && chrome.runtime.sendMessage) {
            var smart = mk('div', 'chips smart');
            askBox.appendChild(smart);
            // o.context (string / object / function): the page's own data (the JSON, spec, diagram …) for better suggestions
            smartRow(smart, {
              style: false, existing: o.chips || [],
              input: function () {
                return smartInput({ tool: (opts.title || '') + (opts.subtitle ? ' — ' + opts.subtitle : ''), purpose: o.placeholder || '', existing: o.chips || [],
                  page: pageContext(doc), context: o.context || opts.context, shown: bd.textContent || '', lastInput: input.value || '' });
              },
              onPick: function (prompt) { input.value = prompt; input.focus(); }
            });
          }
          function submit() {
            var v = input.value.trim();
            if (!v && !o.allowEmpty) { input.focus(); return; }
            if (v && opts.history !== false && o.recent !== false) { rememberPrompt(promptKey, v); }
            resolve(v);
          }
          go.addEventListener('click', submit);
          input.addEventListener('keydown', function (e) {
            e.stopPropagation();
            if (e.key === 'Enter' && (!o.multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
            if (e.key === 'Escape') { if (mount) { input.blur(); } else { api.close(); } }
          });
          closeFns.push(function () { resolve(null); });
          setTimeout(function () { input.focus(); }, 0);
          api.askInput = input;
          api.askButton = go;
        });
      },
      hideAsk: function () { askBox.style.display = 'none'; return api; },
      actions: function (list) {
        if (saved) { saved.ft = []; leaveHistory(); }
        list = (list || []).slice();
        // Every answer is already written in the humanised style (background/writing-style-bg.js), so the extra
        // ✍ Humanise rewrite is only offered when a caller asks for it (opts.humanize === true)
        if (lastKind === 'markdown' && opts.humanize === true && list.length && lastText.trim() &&
            root.chrome && chrome.runtime && chrome.runtime.sendMessage) {
          list.push(humaniseAction());
        }
        setFt(list);
        return api;
      },
      onClose: function (fn) { closeFns.push(fn); return api; },
      /** opts.windowControls only: full screen on / off, minimised on / off */
      maximize: function (on) { setMax(on !== false); return api; },
      minimize: function (on) { setMin(on !== false); return api; },
      get isMaximized() { return box.classList.contains('max'); },
      get isMinimized() { return box.classList.contains('min'); },
      close: function () {
        doc.removeEventListener('keydown', onKey, true);
        host.remove();
        var fns = closeFns.slice();
        closeFns = [];
        fns.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
      }
    };
    return api;
  }

  /**
   * Convenience: run a task in a card with Copy / Try again; returns the card.
   * opts: { title, subtitle, task, input, question, images, as: 'markdown'|'code', actions(text) → [...] }
   */
  function show(opts) {
    var c = card(opts);
    function go() {
      c.loading(opts.loadingText);
      run(opts.task, opts.input, opts).then(function (text) {
        if (!c.host.isConnected) { return; }
        if (opts.as === 'code') { c.code(extractCode(text)); } else { c.markdown(text); }
        var extra = opts.actions ? opts.actions(c.text, text) : [];
        c.actions(extra.concat([
          { label: 'Copy', copy: '' },
          { label: '↻ Try again', onClick: go }
        ]));
      }).catch(function (e) {
        if (e && e.cancelled) { c.close(); return; }
        if (c.host.isConnected) { c.error('AI request failed: ' + (e && e.message ? e.message : e)); c.actions([{ label: '↻ Try again', onClick: go }]); }
      });
    }
    go();
    return c;
  }

  // ═══════════════ Side-by-side change preview (same colours as JSON Compare) ═══════════════
  // diffRows(before, after) → { rows: [{ type: 'same'|'add'|'del'|'mod', a, b, an, bn }], added, removed, modified }
  // sideBySide(target, before, after, opts) / fieldDiff(target, rows, opts) render it (inside cards or pages).

  function splitLines(t) {
    var s = String(t == null ? '' : t).replace(/\r\n?/g, '\n');
    if (s === '') { return []; }
    return s.replace(/\n$/, '').split('\n');
  }

  // Myers O(ND); null when more than maxD lines differ
  function myers(a, b, maxD) {
    var n = a.length, m = b.length, max = n + m, off = max + 1;
    var v = new Int32Array(2 * max + 3), trace = [], d, k, x, y;
    for (d = 0; d <= Math.min(max, maxD); d++) {
      trace.push(v.slice(off - d - 1, off + d + 2));
      for (k = -d; k <= d; k += 2) {
        x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
        y = x - k;
        while (x < n && y < m && a[x] === b[y]) { x++; y++; }
        v[off + k] = x;
        if (x >= n && y >= m) { return myersBack(a, b, trace, d); }
      }
    }
    return null;
  }

  function myersBack(a, b, trace, dEnd) {
    var ops = [], x = a.length, y = b.length;
    for (var d = dEnd; d > 0; d--) {
      var vp = trace[d], o = d + 1, k = x - y;
      var down = k === -d || (k !== d && vp[o + k - 1] < vp[o + k + 1]);
      var pk = down ? k + 1 : k - 1, px = vp[o + pk], py = px - pk;
      var mx = down ? px : px + 1, my = down ? py + 1 : py;
      while (x > mx && y > my) { ops.push(' '); x--; y--; }
      ops.push(down ? '+' : '-');
      x = px; y = py;
    }
    while (x > 0 && y > 0) { ops.push(' '); x--; y--; }
    return ops.reverse();
  }

  // Line ops ' ' / '-' / '+' for a → b: common prefix / suffix, LCS on the middle, Myers when it is big
  function lineOps(A, B) {
    var pre = 0, suf = 0, i;
    while (pre < A.length && pre < B.length && A[pre] === B[pre]) { pre++; }
    while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) { suf++; }
    var a = A.slice(pre, A.length - suf), b = B.slice(pre, B.length - suf), n = a.length, m = b.length;
    var ops = [];
    for (i = 0; i < pre; i++) { ops.push(' '); }
    var mid = null;
    if (n && m && n * m <= 4000000) {
      var w = m + 1, L = new Uint32Array((n + 1) * w), x, y;
      for (x = n - 1; x >= 0; x--) {
        for (y = m - 1; y >= 0; y--) {
          L[x * w + y] = a[x] === b[y] ? L[(x + 1) * w + y + 1] + 1 : Math.max(L[(x + 1) * w + y], L[x * w + y + 1]);
        }
      }
      mid = [];
      var p = 0, q = 0;
      while (p < n && q < m) {
        if (a[p] === b[q]) { mid.push(' '); p++; q++; }
        else if (L[(p + 1) * w + q] >= L[p * w + q + 1]) { mid.push('-'); p++; }
        else { mid.push('+'); q++; }
      }
      while (p++ < n) { mid.push('-'); }
      while (q++ < m) { mid.push('+'); }
    } else if (n && m) {
      mid = myers(a, b, 3000);
    }
    if (!mid) { mid = []; for (i = 0; i < n; i++) { mid.push('-'); } for (i = 0; i < m; i++) { mid.push('+'); } }
    ops = ops.concat(mid);
    for (i = 0; i < suf; i++) { ops.push(' '); }
    return ops;
  }

  // 0..1 similarity of two lines (bigram Dice on trimmed text)
  function similarity(a, b) {
    a = String(a).trim(); b = String(b).trim();
    if (a === b) { return 1; }
    if (a.length < 2 || b.length < 2) { return 0; }
    if (Math.abs(a.length - b.length) > Math.max(a.length, b.length) * 0.7) { return 0; }
    var grams = {}, i, hit = 0;
    for (i = 0; i < a.length - 1; i++) { var g = a.substr(i, 2); grams[g] = (grams[g] || 0) + 1; }
    for (i = 0; i < b.length - 1; i++) { var h = b.substr(i, 2); if (grams[h] > 0) { grams[h]--; hit++; } }
    return (2 * hit) / (a.length + b.length - 2);
  }

  // Pair a removed run with an added run: in-order alignment that maximises similarity (≥ 0.4 to pair)
  function pairRun(dels, adds) {
    var n = dels.length, m = adds.length, out = [], i, j;
    if (!n || !m || n * m > 40000) {
      for (i = 0; i < n; i++) { out.push({ type: 'del', a: dels[i] }); }
      for (j = 0; j < m; j++) { out.push({ type: 'add', b: adds[j] }); }
      return out;
    }
    var w = m + 1, S = new Float64Array((n + 1) * w), sim = new Float64Array(n * m);
    for (i = 0; i < n; i++) { for (j = 0; j < m; j++) { sim[i * m + j] = similarity(dels[i].text, adds[j].text); } }
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) {
        var s = sim[i * m + j], best = Math.max(S[(i + 1) * w + j], S[i * w + j + 1]);
        if (s >= 0.4) { best = Math.max(best, S[(i + 1) * w + j + 1] + s); }
        S[i * w + j] = best;
      }
    }
    i = 0; j = 0;
    while (i < n && j < m) {
      var sv = sim[i * m + j];
      if (sv >= 0.4 && S[i * w + j] === S[(i + 1) * w + j + 1] + sv) { out.push({ type: 'mod', a: dels[i], b: adds[j] }); i++; j++; }
      else if (S[i * w + j] === S[(i + 1) * w + j]) { out.push({ type: 'del', a: dels[i] }); i++; }
      else { out.push({ type: 'add', b: adds[j] }); j++; }
    }
    while (i < n) { out.push({ type: 'del', a: dels[i++] }); }
    while (j < m) { out.push({ type: 'add', b: adds[j++] }); }
    return out;
  }

  function diffRows(before, after) {
    var A = splitLines(before), B = splitLines(after), ops = lineOps(A, B);
    var rows = [], ai = 0, bi = 0, dels = [], adds = [], res = { rows: rows, added: 0, removed: 0, modified: 0 };
    function flush() {
      if (!dels.length && !adds.length) { return; }
      pairRun(dels, adds).forEach(function (r) {
        rows.push({ type: r.type, a: r.a ? r.a.text : null, b: r.b ? r.b.text : null, an: r.a ? r.a.no : null, bn: r.b ? r.b.no : null });
        if (r.type === 'add') { res.added++; } else if (r.type === 'del') { res.removed++; } else { res.modified++; }
      });
      dels = []; adds = [];
    }
    ops.forEach(function (op) {
      if (op === '-') { dels.push({ text: A[ai], no: ++ai }); return; }
      if (op === '+') { adds.push({ text: B[bi], no: ++bi }); return; }
      flush();
      rows.push({ type: 'same', a: A[ai], b: B[bi], an: ++ai, bn: ++bi });
    });
    flush();
    return res;
  }

  // Changed middle of two strings: { pre, a, b, suf }
  function inlineDiff(a, b) {
    a = String(a == null ? '' : a); b = String(b == null ? '' : b);
    var p = 0, s = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) { p++; }
    while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) { s++; }
    return { pre: a.slice(0, p), a: a.slice(p, a.length - s), b: b.slice(p, b.length - s), suf: a.slice(a.length - s) };
  }

  var DIFF_CSS = [
    '.sne-sbs{font:12px/1.5 Consolas,"Cascadia Code",monospace;color:#2d0a1f;border:1px solid rgba(255, 182, 217, 0.6);border-radius:10px;background:#fff;overflow:hidden;margin:4px 0 8px;text-align:left}',
    '.sne-sbs *{box-sizing:border-box}',
    '.sne-sbs-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:5px 8px;font:600 11.5px/1.4 -apple-system,"Segoe UI",Roboto,sans-serif;',
    'background:linear-gradient(135deg,rgba(255, 20, 147, 0.08),rgba(255, 105, 180, 0.04));border-bottom:1px solid rgba(255, 182, 217, 0.5);color:#7a4966}',
    '.sne-sbs-n{padding:1px 7px;border-radius:999px}.sne-sbs-n.add{background:rgba(16,185,129,0.14);color:#047857}',
    '.sne-sbs-n.del{background:rgba(239,68,68,0.12);color:#b91c1c}.sne-sbs-n.mod{background:rgba(245,158,11,0.16);color:#b45309}',
    '.sne-sbs-sp{flex:1}',
    '.sne-sbs-b{font:inherit;font-weight:600;font-size:11px;padding:2px 9px;border-radius:999px;border:1px solid rgba(255, 182, 217, 0.7);background:#fff;color:#c2185b;cursor:pointer}',
    '.sne-sbs-b:hover{background:rgba(255, 240, 247, 1)}.sne-sbs-b:disabled{opacity:.45;cursor:default}',
    '.sne-sbs-body{max-height:var(--sne-sbs-h,46vh);overflow:auto}',
    '.sne-sbs-hd,.sne-sbs-r{display:grid;grid-template-columns:3.2em minmax(0,1fr) 3.2em minmax(0,1fr)}',
    '.sne-sbs.uni .sne-sbs-hd,.sne-sbs.uni .sne-sbs-r{grid-template-columns:3.2em 3.2em minmax(0,1fr)}',
    '.sne-sbs-hd{position:sticky;top:0;z-index:1;background:#fff7fb;border-bottom:1px solid rgba(255, 182, 217, 0.5);font:600 11px/1.8 -apple-system,"Segoe UI",Roboto,sans-serif;color:#c2185b}',
    '.sne-sbs-hd>div{padding:0 8px}',
    '.sne-sbs-ln{color:#b08aa0;text-align:right;padding:0 6px;user-select:none;background:rgba(255, 240, 247, 0.6);border-right:1px solid rgba(255, 182, 217, 0.35)}',
    '.sne-sbs-c{padding:0 8px;white-space:pre-wrap;word-break:break-all;min-height:1.5em}',
    '.sne-sbs-r.del .sne-sbs-c.l,.sne-sbs-r.del.u .sne-sbs-c{background:rgba(239,68,68,0.10);color:#991b1b}',
    '.sne-sbs-r.add .sne-sbs-c.r,.sne-sbs-r.add.u .sne-sbs-c{background:rgba(16,185,129,0.12);color:#065f46}',
    '.sne-sbs-r.mod .sne-sbs-c{background:rgba(245,158,11,0.10);color:#78350f}',
    '.sne-sbs-r .sne-sbs-c.ph{background:repeating-linear-gradient(135deg,rgba(255, 182, 217, 0.18) 0 6px,transparent 6px 12px)}',
    '.sne-sbs-r.mod .l mark{background:rgba(239,68,68,0.28);color:#7f1d1d;border-radius:3px}',
    '.sne-sbs-r.mod .r mark{background:rgba(16,185,129,0.30);color:#064e3b;border-radius:3px}',
    '.sne-sbs-r.cur .sne-sbs-ln{box-shadow:inset 3px 0 0 #ff1493}',
    '.sne-sbs-fold{display:block;width:100%;border:none;border-top:1px dashed rgba(255, 182, 217, 0.6);border-bottom:1px dashed rgba(255, 182, 217, 0.6);',
    'background:rgba(255, 240, 247, 0.7);color:#7a4966;font:11px/1.8 -apple-system,"Segoe UI",Roboto,sans-serif;cursor:pointer;text-align:center}',
    '.sne-sbs-fold:hover{background:rgba(255, 20, 147, 0.08);color:#c2185b}',
    '.sne-sbs-none{padding:10px;color:#7a4966;font:12px -apple-system,"Segoe UI",Roboto,sans-serif}',
    '.sne-fd{width:100%;border-collapse:collapse;font:12px/1.45 -apple-system,"Segoe UI",Roboto,sans-serif;table-layout:fixed}',
    '.sne-fd th{background:#fff7fb;color:#c2185b;font-weight:600;text-align:left;padding:4px 8px;border-bottom:1px solid rgba(255, 182, 217, 0.6)}',
    '.sne-fd td{padding:4px 8px;border-bottom:1px solid rgba(255, 182, 217, 0.3);vertical-align:top;word-break:break-word;white-space:pre-wrap}',
    '.sne-fd td.f{font-weight:600;color:#7a4966}.sne-fd td.f small{display:block;font-weight:400;color:#b08aa0}',
    '.sne-fd tr.add td.n{background:rgba(16,185,129,0.12);color:#065f46}',
    '.sne-fd tr.add td.o,.sne-fd tr.del td.n{background:repeating-linear-gradient(135deg,rgba(255, 182, 217, 0.18) 0 6px,transparent 6px 12px);color:#b08aa0;font-style:italic}',
    '.sne-fd tr.del td.o{background:rgba(239,68,68,0.10);color:#991b1b}',
    '.sne-fd tr.mod td.o,.sne-fd tr.mod td.n{background:rgba(245,158,11,0.10);color:#78350f}',
    '.sne-fd tr.mod td.o mark{background:rgba(239,68,68,0.28);color:#7f1d1d;border-radius:3px}',
    '.sne-fd tr.mod td.n mark{background:rgba(16,185,129,0.30);color:#064e3b;border-radius:3px}',
    '.sne-fd tr.skip td{color:#b91c1c;background:rgba(239,68,68,0.05)}',
    // polish: brand border / header, clearer buttons and focus, thin scrollbars
    '.sne-sbs{border-color:rgba(226, 0, 116, 0.18);border-radius:12px;box-shadow:0 6px 18px -12px rgba(226, 0, 116, 0.35)}',
    '.sne-sbs-bar{padding:6px 10px;background:linear-gradient(135deg,rgba(226, 0, 116, 0.08),rgba(245, 140, 195, 0.06));border-bottom-color:rgba(226, 0, 116, 0.14)}',
    '.sne-sbs-b{border-color:rgba(226, 0, 116, 0.25);color:#b0005b;transition:background .15s ease,border-color .15s ease}',
    '.sne-sbs-b:hover:not(:disabled){background:#fff0f7;border-color:rgba(226, 0, 116, 0.45)}',
    '.sne-sbs-b:focus-visible,.sne-sbs-fold:focus-visible{outline:2px solid #e20074;outline-offset:2px}',
    '.sne-sbs-hd{color:#b0005b}.sne-sbs-r.cur .sne-sbs-ln{box-shadow:inset 3px 0 0 #e20074}',
    '.sne-sbs-body{scrollbar-width:thin;scrollbar-color:rgba(226, 0, 116, 0.35) transparent}',
    '.sne-fd th{color:#b0005b}',
    '@media (forced-colors:active){.sne-sbs{border:1px solid CanvasText;box-shadow:none}}',
    '@media (prefers-reduced-motion:reduce){.sne-sbs-b{transition:none}}',
    '.card.wide{width:min(980px,calc(100vw - 32px))}'
  ].join('');

  // Inject the diff styles once into the document or shadow root that holds `el`
  function ensureDiffCss(el) {
    var rootNode = el.getRootNode ? el.getRootNode() : (el.ownerDocument || document);
    var target = rootNode && rootNode.nodeType === 11 ? rootNode : (rootNode && rootNode.head) || (el.ownerDocument || document).head || (el.ownerDocument || document).documentElement;
    if (!target || (target.querySelector && target.querySelector('style[data-sne-diff-css]'))) { return; }
    var st = (el.ownerDocument || document).createElement('style');
    st.setAttribute('data-sne-diff-css', '');
    st.textContent = DIFF_CSS;
    target.appendChild(st);
  }

  var VIEW_KEY = 'sne-diff-view';
  function viewPref() { try { return root.localStorage && root.localStorage.getItem(VIEW_KEY) === 'unified' ? 'unified' : 'split'; } catch (e) { return 'split'; } }
  function setViewPref(v) { try { if (root.localStorage) { root.localStorage.setItem(VIEW_KEY, v); } } catch (e) { /* ignore */ } }

  // Word-level changes of two strings → { a: [{ t, ch }], b: [{ t, ch }] } (ch = changed); falls back
  // to the changed middle (inlineDiff) when the strings are long
  function wordSegs(a, b) {
    a = String(a == null ? '' : a); b = String(b == null ? '' : b);
    var re = /\s+|[A-Za-z0-9_\u00C0-\uFFFF]+|[^\sA-Za-z0-9_\u00C0-\uFFFF]/g;
    var A = a.match(re) || [], B = b.match(re) || [], n = A.length, m = B.length;
    if (n * m > 250000) {
      var d = inlineDiff(a, b);
      return { a: [{ t: d.pre }, { t: d.a, ch: true }, { t: d.suf }], b: [{ t: d.pre }, { t: d.b, ch: true }, { t: d.suf }] };
    }
    var w = m + 1, L = new Uint32Array((n + 1) * w), i, j;
    for (i = n - 1; i >= 0; i--) {
      for (j = m - 1; j >= 0; j--) { L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]); }
    }
    var sa = [], sb = [];
    function push(list, t, ch) {
      var last = list[list.length - 1];
      if (last && !!last.ch === ch) { last.t += t; } else { list.push({ t: t, ch: ch }); }
    }
    i = 0; j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { push(sa, A[i], false); push(sb, B[j], false); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) { push(sa, A[i++], true); }
      else { push(sb, B[j++], true); }
    }
    while (i < n) { push(sa, A[i++], true); }
    while (j < m) { push(sb, B[j++], true); }
    // whitespace-only changes inside unchanged text are not worth a highlight
    [sa, sb].forEach(function (list) { list.forEach(function (s) { if (s.ch && !s.t.trim()) { s.ch = false; } }); });
    return { a: sa, b: sb };
  }

  function markInto(doc, cell, segs) {
    segs.forEach(function (s) {
      if (!s.t) { return; }
      if (s.ch) { var mk = doc.createElement('mark'); mk.textContent = s.t; cell.appendChild(mk); }
      else { cell.appendChild(doc.createTextNode(s.t)); }
    });
  }

  // Widen an AI card that hosts a side-by-side view
  function widenCard(el) {
    var c = el && el.closest ? el.closest('.card') : null;
    if (c && c.parentNode && c.parentNode.nodeType === 11) { c.classList.add('wide'); }
  }

  /**
   * Render a side-by-side (or unified) line diff into `target`.
   * opts: { labels: ['Current', 'New'], context: 3, maxRows: 3000, height: '46vh', view: 'split'|'unified', wide: true }
   * → { added, removed, modified, changes, el, next(), prev() }
   */
  function sideBySide(target, before, after, opts) {
    opts = opts || {};
    var doc = target.ownerDocument || document;
    ensureDiffCss(target);
    if (opts.wide !== false) { widenCard(target); }
    var d = diffRows(before, after);
    var ctx = opts.context == null ? 3 : opts.context;
    var maxRows = opts.maxRows || 3000;
    var labels = opts.labels || ['Current', 'New'];
    var view = opts.view || viewPref();
    var wrap = doc.createElement('div');
    wrap.className = 'sne-sbs';
    if (opts.height) { wrap.style.setProperty('--sne-sbs-h', opts.height); }
    var bar = doc.createElement('div');
    bar.className = 'sne-sbs-bar';
    function pill(cls, text) { var s = doc.createElement('span'); s.className = 'sne-sbs-n ' + cls; s.textContent = text; bar.appendChild(s); }
    pill('add', '+' + d.added + ' added');
    pill('del', '−' + d.removed + ' removed');
    pill('mod', '~' + d.modified + ' changed');
    var sp = doc.createElement('span'); sp.className = 'sne-sbs-sp'; bar.appendChild(sp);
    function btn(text, title, fn) {
      var b = doc.createElement('button'); b.type = 'button'; b.className = 'sne-sbs-b'; b.textContent = text; b.title = title;
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); fn(); });
      bar.appendChild(b); return b;
    }
    if (opts.snippet) {
      var snipB = btn('⭐', 'Save the new code as a snippet', function () {
        saveSnippet(after, { document: doc, language: opts.language, scope: opts.snippetScope });
      });
      snipB.classList.add('snip-b');
    }
    var prevB = btn('↑ Prev', 'Previous change', function () { go(-1); });
    var nextB = btn('↓ Next', 'Next change', function () { go(1); });
    var viewB = btn(view === 'unified' ? '⇆ Side by side' : '≡ Unified', 'Switch the view (remembered)', function () {
      view = view === 'unified' ? 'split' : 'unified';
      setViewPref(view);
      viewB.textContent = view === 'unified' ? '⇆ Side by side' : '≡ Unified';
      draw();
    });
    wrap.appendChild(bar);
    var body = doc.createElement('div');
    body.className = 'sne-sbs-body';
    wrap.appendChild(body);
    target.appendChild(wrap);

    var opened = {};     // fold index → true
    var limit = maxRows;
    var changeEls = [], cur = -1;

    function cell(cls, text) { var c = doc.createElement('div'); c.className = cls; if (text != null) { c.textContent = text; } return c; }

    function rowEl(r) {
      var el = doc.createElement('div');
      el.className = 'sne-sbs-r ' + r.type + (view === 'unified' ? ' u' : '');
      if (view === 'unified') {
        // unified: one row per side; a modified pair becomes − then +
        el.appendChild(cell('sne-sbs-ln', r.an == null ? '' : String(r.an)));
        el.appendChild(cell('sne-sbs-ln', r.bn == null ? '' : String(r.bn)));
        el.appendChild(cell('sne-sbs-c', (r.type === 'add' ? '+ ' : r.type === 'del' ? '− ' : '  ') + (r.type === 'add' ? r.b : r.a)));
        return el;
      }
      var l = cell('sne-sbs-c l' + (r.a == null ? ' ph' : '')), rr = cell('sne-sbs-c r' + (r.b == null ? ' ph' : ''));
      if (r.type === 'mod') {
        var dd = wordSegs(r.a, r.b);
        markInto(doc, l, dd.a);
        markInto(doc, rr, dd.b);
      } else {
        if (r.a != null) { l.textContent = r.a; }
        if (r.b != null) { rr.textContent = r.b; }
      }
      el.appendChild(cell('sne-sbs-ln', r.an == null ? '' : String(r.an)));
      el.appendChild(l);
      el.appendChild(cell('sne-sbs-ln', r.bn == null ? '' : String(r.bn)));
      el.appendChild(rr);
      return el;
    }

    function expandUnified(rows) {
      if (view !== 'unified') { return rows; }
      var out = [];
      rows.forEach(function (r) {
        if (r.type === 'mod') {
          out.push({ type: 'del', a: r.a, an: r.an, b: null, bn: null, first: true });
          out.push({ type: 'add', b: r.b, bn: r.bn, a: null, an: null });
        } else { out.push(r); }
      });
      return out;
    }

    function draw() {
      wrap.classList.toggle('uni', view === 'unified');
      body.textContent = '';
      changeEls = []; cur = -1;
      var hd = doc.createElement('div');
      hd.className = 'sne-sbs-hd';
      if (view === 'unified') {
        hd.appendChild(cell('', '')); hd.appendChild(cell('', '')); hd.appendChild(cell('', labels[0] + ' → ' + labels[1]));
      } else {
        hd.appendChild(cell('', '')); hd.appendChild(cell('', labels[0])); hd.appendChild(cell('', '')); hd.appendChild(cell('', labels[1]));
      }
      body.appendChild(hd);
      if (!d.added && !d.removed && !d.modified) {
        body.appendChild(cell('sne-sbs-none', 'No changes.'));
        prevB.disabled = nextB.disabled = true;
        return;
      }
      var rows = d.rows, keep = new Array(rows.length), i;
      rows.forEach(function (r, idx) {
        if (r.type === 'same') { return; }
        for (var k = Math.max(0, idx - ctx); k <= Math.min(rows.length - 1, idx + ctx); k++) { keep[k] = true; }
      });
      // Unchanged runs outside the context fold to one button (id = first row index), until opened
      var shown = 0, lastChange = false, hidden = 0;
      for (i = 0; i < rows.length;) {
        if (shown >= limit) { hidden = rows.length - i; break; }
        if (!keep[i] && !opened[i]) {
          var start = i;
          while (i < rows.length && !keep[i]) { i++; }
          var count = i - start;
          var f = doc.createElement('button');
          f.type = 'button';
          f.className = 'sne-sbs-fold';
          f.textContent = '⋯ ' + count + ' unchanged line' + (count === 1 ? '' : 's');
          f.title = 'Show them';
          f.addEventListener('click', (function (n) { return function (e) { e.preventDefault(); e.stopPropagation(); opened[n] = true; draw(); }; })(start));
          body.appendChild(f);
          lastChange = false;
          continue;
        }
        if (!keep[i]) {
          // an opened fold: mark the whole run as kept so it renders row by row
          for (var q = i; q < rows.length && !keep[q]; q++) { keep[q] = true; }
        }
        var list = expandUnified([rows[i]]);
        for (var j = 0; j < list.length; j++) {
          var el = rowEl(list[j]);
          body.appendChild(el);
          shown++;
          if (rows[i].type !== 'same' && !lastChange && !j) { changeEls.push(el); }
        }
        lastChange = rows[i].type !== 'same';
        i++;
      }
      if (hidden) {
        var more = doc.createElement('button');
        more.type = 'button';
        more.className = 'sne-sbs-fold';
        more.textContent = 'Show more (' + hidden + ' rows not shown)';
        more.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); limit += maxRows; draw(); });
        body.appendChild(more);
      }
      prevB.disabled = nextB.disabled = !changeEls.length;
    }

    function go(dir) {
      if (!changeEls.length) { return; }
      if (changeEls[cur]) { changeEls[cur].classList.remove('cur'); }
      cur = cur < 0 ? (dir > 0 ? 0 : changeEls.length - 1) : (cur + dir + changeEls.length) % changeEls.length;
      var el = changeEls[cur];
      el.classList.add('cur');
      body.scrollTop = Math.max(0, el.offsetTop - body.clientHeight / 3);
    }

    draw();
    return { added: d.added, removed: d.removed, modified: d.modified, changes: d.added + d.removed + d.modified, el: wrap,
      next: function () { go(1); }, prev: function () { go(-1); }, redraw: draw };
  }

  // Classify one field change: 'same' | 'add' | 'del' | 'mod'
  function fieldStatus(before, after) {
    var a = before == null ? '' : String(before), b = after == null ? '' : String(after);
    if (a === b) { return 'same'; }
    if (!a) { return 'add'; }
    if (!b) { return 'del'; }
    return 'mod';
  }

  /**
   * Field-level preview: Field | Current | New.
   * rows: [{ label, name?, before, after, note? , skipped? }]; opts: { labels: ['Current', 'New'], emptyText: '(empty)' }
   */
  function fieldDiff(target, rows, opts) {
    opts = opts || {};
    var doc = target.ownerDocument || document;
    ensureDiffCss(target);
    if (opts.wide) { widenCard(target); }
    var labels = opts.labels || ['Current', 'New'];
    var empty = opts.emptyText || '(empty)';
    var t = doc.createElement('table');
    t.className = 'sne-fd';
    var head = doc.createElement('tr');
    ['Field', labels[0], labels[1]].forEach(function (h, i) {
      var th = doc.createElement('th'); th.textContent = h; if (!i) { th.style.width = '28%'; } head.appendChild(th);
    });
    t.appendChild(head);
    var counts = { added: 0, removed: 0, modified: 0 };
    (rows || []).forEach(function (r) {
      var st = r.skipped ? 'skip' : fieldStatus(r.before, r.after);
      if (st === 'add') { counts.added++; } else if (st === 'del') { counts.removed++; } else if (st === 'mod') { counts.modified++; }
      var tr = doc.createElement('tr');
      tr.className = st;
      var f = doc.createElement('td'); f.className = 'f'; f.textContent = r.label || r.name || '';
      if (r.name && r.label && r.name !== r.label) { var sm = doc.createElement('small'); sm.textContent = r.name; f.appendChild(sm); }
      var o = doc.createElement('td'); o.className = 'o';
      var n = doc.createElement('td'); n.className = 'n';
      var a = r.before == null ? '' : String(r.before), b = r.after == null ? '' : String(r.after);
      if (st === 'mod') {
        var dd = wordSegs(a, b);
        markInto(doc, o, dd.a);
        markInto(doc, n, dd.b);
      } else {
        o.textContent = a || empty;
        n.textContent = r.skipped ? (r.note || b || 'skipped') : (b || empty);
      }
      if (r.note && !r.skipped) { n.title = r.note; }
      tr.appendChild(f); tr.appendChild(o); tr.appendChild(n);
      t.appendChild(tr);
    });
    target.appendChild(t);
    return { el: t, added: counts.added, removed: counts.removed, modified: counts.modified };
  }

  // ═══════════════ ⭐ Save as snippet (sne_custom_snippets, the code editor's / Options' snippet list) ═══════════════
  var SNIPPETS_KEY = 'sne_custom_snippets';
  var SNIP_SEED_FLAG = 'sne_snippets_seeded_v1';
  var SNIP_LANGS = ['javascript', 'typescript', 'json', 'html', 'xml', 'css', 'sql', 'yaml', 'plantuml', 'dot', 'markdown', 'shell', 'python', 'text'];
  var SNIP_SCOPES = ['Script Include', 'Business Rule', 'Client Script', 'UI Action', 'UI Policy', 'UI Page', 'UI Script', 'Fix Script',
    'Background Script', 'Scheduled Job', 'Service Portal widget', 'Scripted REST', 'Flow / Action script', 'ATF step', 'Transform script', 'Generic'];
  var SNIP_CSS = [
    ':host{all:initial}',
    '.ov{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(59, 10, 36, 0.18);',
    'font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:#3b0a24}',
    '.dlg{width:min(520px,calc(100vw - 32px));max-height:calc(100vh - 40px);overflow:auto;box-sizing:border-box;border-radius:16px;padding:14px 16px;',
    'background:linear-gradient(160deg,rgba(255,255,255,0.97),rgba(255, 240, 247, 0.98));border:1px solid rgba(255, 182, 217, 0.7);',
    'box-shadow:0 18px 50px rgba(255, 20, 147, 0.25);backdrop-filter:blur(14px)}',
    'h3{margin:0 0 10px;font-size:15px;background:linear-gradient(135deg,#e20074,#ff75b9);-webkit-background-clip:text;background-clip:text;color:transparent}',
    'label{display:block;font-size:11.5px;font-weight:600;color:#9d174d;margin:8px 0 3px}',
    'input,select,textarea{width:100%;box-sizing:border-box;font:inherit;font-size:12.5px;padding:6px 9px;border-radius:9px;border:1px solid rgba(236, 72, 153, 0.35);background:#fff;color:#3b0a24;outline:none}',
    'input:focus,select:focus,textarea:focus{border-color:#ec4899;box-shadow:0 0 0 3px rgba(236, 72, 153, 0.15)}',
    '.row{display:flex;gap:8px}.row>div{flex:1;min-width:0}',
    'pre{margin:8px 0 0;max-height:150px;overflow:auto;padding:8px 10px;border-radius:9px;background:rgba(253, 242, 248, 0.9);border:1px solid rgba(255, 182, 217, 0.5);',
    'font:11.5px/1.45 Consolas,"Cascadia Code",monospace;white-space:pre}',
    '.st{min-height:18px;font-size:11.5px;color:#7a4966;margin-top:8px}.st.err{color:#b91c1c}.st.ok{color:#047857}',
    '.ft{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;margin-top:10px}',
    'button{font:inherit;font-size:12px;font-weight:600;padding:6px 13px;border-radius:999px;border:1px solid rgba(255, 182, 217, 0.7);background:#fff;color:#c2185b;cursor:pointer}',
    'button:hover{background:#fdf2f8}button.pri{background:linear-gradient(135deg,#ff1493,#ff69b4);color:#fff;border-color:transparent}',
    'button:disabled{opacity:.55;cursor:progress}.hint{font-weight:400;color:#7a4a63}',
    '.ov{-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);animation:sne-ov-in .2s ease backwards}.dlg{animation:sne-dlg-in .26s cubic-bezier(.2,.8,.2,1) backwards}',
    '@keyframes sne-ov-in{from{opacity:0}}@keyframes sne-dlg-in{from{opacity:0;transform:translateY(8px) scale(.97)}}',
    'button.pri{background:linear-gradient(135deg,#e20074,#b0005b)}button.pri:hover:not(:disabled){background:linear-gradient(135deg,#f0198a,#c2005f)}',
    'button{transition:background .15s ease,border-color .15s ease,transform .15s ease}button:active:not(:disabled){transform:scale(.97)}',
    'button:focus-visible{outline:2px solid #e20074;outline-offset:2px}',
    'input:focus,select:focus,textarea:focus{border-color:#e20074;box-shadow:0 0 0 3px rgba(226, 0, 116, 0.18)}',
    '@media (forced-colors:active){.dlg{border:1px solid CanvasText;background:Canvas;box-shadow:none}h3{color:CanvasText;background:none}button.pri{background:Highlight;color:HighlightText}}',
    '@media (prefers-reduced-motion:reduce){.ov,.dlg{animation:none}button{transition:none}button:active:not(:disabled){transform:none}}'
  ].join('');

  function snipStore() { try { return root.chrome && chrome.storage && chrome.storage.local ? chrome.storage.local : null; } catch (e) { return null; } }

  function R() { return root.SNEChatResilience || null; }

  // Without shared/chat-resilience.js (pages that don't load it): the same record format
  function buildSnippetRecord(o) {
    if (R()) { return R().buildSnippet(o); }
    var esc = String(o.code || '').replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/\}/g, '\\}');
    var trig = String(o.trigger || o.name || 'snippet').replace(/\s+/g, '');
    return { label: trig, detail: o.description ? (o.name || trig) + ' — ' + o.description : (o.name || trig), insertText: esc,
      name: o.name || trig, description: o.description || '', language: o.language || 'javascript', scope: o.scope || undefined, source: 'ai', createdAt: Date.now() };
  }

  /** Save code as a snippet. mode: 'replace' | 'keep'. → Promise<{ status: 'saved'|'exists', record, replaced }> */
  function storeSnippet(rec, mode) {
    var st = snipStore();
    if (!st) { return Promise.reject(new Error('Snippets can only be saved inside the extension.')); }
    return new Promise(function (resolve, reject) {
      st.get([SNIPPETS_KEY, SNIP_SEED_FLAG], function (d) {
        d = d || {};
        var list = Array.isArray(d[SNIPPETS_KEY]) ? d[SNIPPETS_KEY].slice() : [];
        var o = {};
        // A first snippet must not hide the bundled defaults (Options seeds them only into an empty list)
        if (!list.length && !d[SNIP_SEED_FLAG] && Array.isArray(root.SN_DEFAULT_SNIPPETS)) {
          list = root.SN_DEFAULT_SNIPPETS.map(function (s) { return Object.assign({}, s); });
          o[SNIP_SEED_FLAG] = true;
        }
        var exists = list.some(function (s) { return s && String(s.label).toLowerCase() === String(rec.label).toLowerCase(); });
        if (exists && !mode) { resolve({ status: 'exists', record: rec }); return; }
        var res = R() ? R().addSnippet(list, rec, mode) : (function () {
          var l = list.filter(function (s) { return !(mode === 'replace' && String(s.label).toLowerCase() === String(rec.label).toLowerCase()); });
          if (exists && mode !== 'replace') { rec = Object.assign({}, rec, { label: rec.label + '2' }); }
          l.push(rec);
          return { list: l, record: rec, replaced: exists && mode === 'replace' };
        })();
        o[SNIPPETS_KEY] = res.list;
        try {
          st.set(o, function () {
            var err = root.chrome && chrome.runtime && chrome.runtime.lastError;
            if (err) { reject(new Error(err.message)); return; }
            resolve({ status: 'saved', record: res.record, replaced: res.replaced });
          });
        } catch (e) { reject(e); }
      });
    });
  }

  function snipToast(doc, text) {
    var host = doc.createElement('div');
    var sh = host.attachShadow({ mode: 'open' });
    var st = doc.createElement('style');
    st.textContent = ':host{all:initial}.t{position:fixed;z-index:2147483647;bottom:22px;left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;' +
      'padding:9px 14px;border-radius:999px;background:linear-gradient(135deg,#ff1493,#ff69b4);color:#fff;font:600 12.5px -apple-system,"Segoe UI",sans-serif;' +
      'box-shadow:0 10px 28px rgba(255, 20, 147, 0.35)}button{font:inherit;border:1px solid rgba(255,255,255,.7);background:rgba(255,255,255,.15);color:#fff;border-radius:999px;padding:3px 10px;cursor:pointer}';
    sh.appendChild(st);
    var t = doc.createElement('div');
    t.className = 't';
    t.textContent = text;
    var open = doc.createElement('button');
    open.textContent = 'Open';
    open.title = 'Options → Snippets';
    open.addEventListener('click', function () {
      try { chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS_PAGE' }, function () { void chrome.runtime.lastError; }); } catch (e) { /* ignore */ }
      host.remove();
    });
    t.appendChild(open);
    sh.appendChild(t);
    (doc.body || doc.documentElement).appendChild(host);
    setTimeout(function () { host.remove(); }, 5000);
  }

  /**
   * ⭐ Save as snippet dialog: name, trigger, description, language (auto-detected), scope tag; the AI suggests
   * name / trigger / description (task 'snippet-meta', your provider). → Promise<record | null>
   * opts: { language, scope, name, document }
   */
  function saveSnippet(code, opts) {
    opts = opts || {};
    var doc = opts.document || document;
    code = String(code || '').replace(/\s+$/, '');
    if (!code.trim()) { return Promise.resolve(null); }
    var lang = R() ? R().detectLanguage(code, opts.language) : (opts.language || 'javascript');
    return new Promise(function (resolve) {
      var host = doc.createElement('div');
      host.setAttribute('data-sne-snippet-dialog', '');
      var sh = host.attachShadow({ mode: 'open' });
      var style = doc.createElement('style');
      style.textContent = SNIP_CSS;
      sh.appendChild(style);
      function el(tag, attrs, text) {
        var e = doc.createElement(tag);
        Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
        if (text != null) { e.textContent = text; }
        return e;
      }
      var ov = el('div', { 'class': 'ov' });
      var dlg = el('div', { 'class': 'dlg', role: 'dialog', 'aria-label': 'Save as snippet' });
      dlg.appendChild(el('h3', null, '⭐ Save as snippet'));
      function field(labelText, input, hint) {
        var w = el('div');
        var l = el('label', null, labelText);
        if (hint) { l.appendChild(el('span', { 'class': 'hint' }, ' ' + hint)); }
        w.appendChild(l);
        w.appendChild(input);
        return w;
      }
      var name = el('input', { type: 'text', placeholder: 'e.g. Query active records' });
      var trig = el('input', { type: 'text', placeholder: 'e.g. grActive', spellcheck: 'false' });
      var desc = el('input', { type: 'text', placeholder: 'What the snippet does (optional)' });
      var langSel = el('select');
      SNIP_LANGS.forEach(function (l) { var o = el('option', { value: l }, l); if (l === lang) { o.selected = true; } langSel.appendChild(o); });
      var scope = el('input', { type: 'text', list: 'sne-snip-scopes', placeholder: 'e.g. Business Rule' });
      var dl = el('datalist', { id: 'sne-snip-scopes' });
      SNIP_SCOPES.forEach(function (s) { dl.appendChild(el('option', { value: s })); });
      if (opts.name) { name.value = opts.name; }
      if (opts.scope) { scope.value = opts.scope; }
      var r1 = el('div', { 'class': 'row' });
      r1.appendChild(field('Name', name));
      r1.appendChild(field('Trigger', trig, '(type it in the code editor)'));
      dlg.appendChild(r1);
      dlg.appendChild(field('Description', desc));
      var r2 = el('div', { 'class': 'row' });
      r2.appendChild(field('Language', langSel));
      r2.appendChild(field('Scope tag', scope));
      dlg.appendChild(r2);
      dlg.appendChild(dl);
      var pre = el('pre');
      var lines = code.split('\n');
      pre.textContent = lines.slice(0, 40).join('\n') + (lines.length > 40 ? '\n… (' + (lines.length - 40) + ' more lines)' : '');
      dlg.appendChild(pre);
      var stat = el('div', { 'class': 'st' }, '✨ Asking the AI for a name and description…');
      dlg.appendChild(stat);
      var ft = el('div', { 'class': 'ft' });
      dlg.appendChild(ft);
      ov.appendChild(dlg);
      sh.appendChild(ov);
      (doc.body || doc.documentElement).appendChild(host);

      var touched = { name: !!opts.name, trig: false, desc: false, scope: !!opts.scope };
      name.addEventListener('input', function () { touched.name = true; if (!touched.trig && R()) { trig.value = R().triggerFrom(name.value); } });
      trig.addEventListener('input', function () { touched.trig = true; });
      desc.addEventListener('input', function () { touched.desc = true; });
      scope.addEventListener('input', function () { touched.scope = true; });
      if (opts.name && R()) { trig.value = R().triggerFrom(opts.name); }

      var done = false;
      function finish(v) {
        if (done) { return; }
        done = true;
        doc.removeEventListener('keydown', onKey, true);
        host.remove();
        resolve(v);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); finish(null); }
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); save(); }
        else { e.stopPropagation(); }
      }
      doc.addEventListener('keydown', onKey, true);
      ov.addEventListener('mousedown', function (e) { if (e.target === ov) { finish(null); } });
      dlg.addEventListener('keydown', function (e) { e.stopPropagation(); });

      function buttons(list) {
        ft.textContent = '';
        list.forEach(function (b) {
          var x = el('button', b.primary ? { 'class': 'pri', type: 'button' } : { type: 'button' }, b.label);
          if (b.title) { x.title = b.title; }
          x.addEventListener('click', function () { b.onClick(x); });
          ft.appendChild(x);
        });
      }
      function mainButtons() {
        buttons([
          { label: 'Cancel', onClick: function () { finish(null); } },
          { label: '✨ Suggest', title: 'Ask the AI for a name, trigger and description', onClick: function () { suggest(true); } },
          { label: '⭐ Save', primary: true, title: 'Save (Ctrl+Enter)', onClick: function () { save(); } }
        ]);
      }
      mainButtons();

      function suggest(force) {
        stat.className = 'st';
        stat.textContent = '✨ Asking the AI for a name and description…';
        var input = 'Language: ' + langSel.value + (scope.value ? '\nScope: ' + scope.value : '') + '\n\nCode:\n' + code;
        run('snippet-meta', input, { leakLabel: 'the code' }).then(function (text) {
          if (done) { return; }
          var j = extractJson(text) || {};
          if (j.name && (force || !touched.name)) { name.value = String(j.name); }
          if ((j.trigger || j.name) && (force || !touched.trig)) {
            trig.value = String(j.trigger || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || (R() ? R().triggerFrom(name.value) : name.value.replace(/\s+/g, '')); // cap-ok: identifier / file name (OS and platform naming rules), not text
          }
          if (j.description && (force || !touched.desc)) { desc.value = String(j.description); }
          if (j.scope && (force || !touched.scope)) { scope.value = String(j.scope); }
          if (j.language && SNIP_LANGS.indexOf(String(j.language).toLowerCase()) >= 0 && !opts.language) { langSel.value = String(j.language).toLowerCase(); }
          stat.textContent = 'Suggested by the AI — change anything you like.';
        }).catch(function (e) {
          if (done) { return; }
          stat.textContent = e && e.cancelled ? '' : 'No AI suggestion (' + (e && e.message || e) + '). Fill in the name yourself.';
          if (!name.value) { name.focus(); }
        });
      }

      function record() {
        return buildSnippetRecord({ code: code, name: name.value.trim(), trigger: trig.value.trim(), description: desc.value.trim(),
          language: langSel.value, scope: scope.value.trim() });
      }
      function saved(r) {
        snipToast(doc, '⭐ Saved “' + r.record.label + '” — find it in Options → Snippets');
        finish(r.record);
      }
      function fail(e) { stat.className = 'st err'; stat.textContent = 'Could not save: ' + (e && e.message || e); mainButtons(); }
      function save() {
        if (!name.value.trim() && !trig.value.trim()) { stat.className = 'st err'; stat.textContent = 'Give the snippet a name or a trigger.'; name.focus(); return; }
        var rec = record();
        storeSnippet(rec, null).then(function (r) {
          if (r.status === 'saved') { saved(r); return; }
          stat.className = 'st err';
          stat.textContent = 'A snippet with the trigger “' + rec.label + '” already exists.';
          buttons([
            { label: '← Back', onClick: function () { stat.className = 'st'; stat.textContent = ''; mainButtons(); trig.focus(); } },
            { label: 'Keep both', title: 'Save this one under a new trigger', onClick: function () { storeSnippet(rec, 'keep').then(saved, fail); } },
            { label: 'Replace', primary: true, onClick: function () { storeSnippet(rec, 'replace').then(saved, fail); } }
          ]);
        }, fail);
      }

      setTimeout(function () { try { name.focus(); } catch (e) { /* ignore */ } }, 0);
      if (opts.suggest !== false) { suggest(false); } else { stat.textContent = ''; }
    });
  }

  /** A small "⭐" button that opens saveSnippet for the code returned by getCode(). */
  function snippetButton(doc, getCode, opts) {
    var b = doc.createElement('button');
    b.type = 'button';
    b.className = (opts && opts.className) || 'snip';
    b.textContent = (opts && opts.label) || '⭐';
    b.title = 'Save as snippet (Options → Snippets, code editor completions)';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var code = typeof getCode === 'function' ? getCode() : getCode;
      saveSnippet(code, Object.assign({ document: doc }, opts || {}));
    });
    return b;
  }

  root.SNEAI = {
    run: run,
    card: card,
    show: show,
    diffRows: diffRows,
    inlineDiff: inlineDiff,
    wordSegs: wordSegs,
    sideBySide: sideBySide,
    fieldDiff: fieldDiff,
    diffCss: function () { return DIFF_CSS; },
    leakGuardOk: leakGuardOk, leakGate: leakGate, leakFindingsView: leakFindingsView,
    extractCode: extractCode,
    extractJson: extractJson,
    renderMarkdown: renderMarkdown,
    appendText: appendText, tbpLink: tbpLink, tbpCitations: tbpCitations, TBP_PAGES: TBP_PAGES, TBP_BASE: TBP_BASE,
    saveSnippet: saveSnippet,
    snippetButton: snippetButton,
    storeSnippet: storeSnippet,
    recentPrompts: recentPrompts,
    rememberPrompt: rememberPrompt,
    forgetPrompt: forgetPrompt,
    pageContext: pageContext, smartRow: smartRow, smartInput: smartInput,
    contextSuggestions: contextSuggestions,
    smartEnabled: smartEnabled,
    setSmartEnabled: setSmartEnabled,
    dictate: dictate,
    chipLabel: chipLabel,
    history: history,
    addHistory: addHistory,
    clearHistory: clearHistory
  };
})(typeof self !== 'undefined' ? self : this);
