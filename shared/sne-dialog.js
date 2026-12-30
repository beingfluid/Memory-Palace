/**
 * SNEDialog — the one dialog engine of the extension: alert / confirm / prompt / toast / progress on sweetalert2
 * (libs/sweetalert2/, MIT, vendored by scripts/vendor-sweetalert2.js), themed with the UI kit tokens (#e20074 accent,
 * dark mode through the kit's data-theme, the extension font).
 *
 * Load order on a page:  libs/sweetalert2/sweetalert2.min.js, libs/sweetalert2/sweetalert2-css.js (or link
 * sweetalert2.min.css), shared/sne-ui.js (optional), shared/sne-dialog.js. SNEUI.confirm / SNEUI.toast use SNEDialog
 * when it is loaded and usable; SNEDialog falls back to the kit dialog (SNEUI.dialog / SNEUI._toastKit) and finally to
 * window.alert / confirm / prompt when Swal is missing.
 *
 *   SNEDialog.alert({title, text, icon, okLabel, timer})                     → Promise<void>
 *   SNEDialog.confirm({title, text, danger, okLabel, cancelLabel, icon})      → Promise<boolean>
 *   SNEDialog.prompt({title, text, input: 'text'|'textarea'|'select'|'checkbox', value, placeholder, label,
 *                     options: [{value, label}] | {value: label}, okLabel, cancelLabel, validate(v) → message|''})
 *                                                                             → Promise<string | boolean | null>  (null = cancelled)
 *   SNEDialog.toast({icon: info|success|warning|error|question, text, timer (ms, 0 = until closed)} | text)
 *                                                                             → Promise<void> (queued, one at a time)
 *   SNEDialog.progress({title, text, value 0..1 | null (= running), cancelLabel, onCancel})
 *                                                                             → {update(value, text), close()}
 *   SNEDialog.usable(opts) / close() / isOpen()
 *
 * Safety: data is never rendered as HTML. Swal fills titles with `titleText` (innerText) and messages with `text`
 * (textContent); button labels, select labels, placeholders, input labels and validation messages are HTML-escaped
 * first (Swal parses those strings as HTML); `html` is only ever a DOM node built here. The `template` option is never
 * used (it is the only place the library calls new Function).
 * Shadow roots: sweetalert2 finds its popup with document.body.querySelector and changes <html> / <body> classes, so it
 * only runs for targets in the light DOM of the document; a target inside a shadow root (content-script panels) gets
 * the kit dialog in that root instead (SNEUI.dialog with {root}).
 */
(function (root) {
  'use strict';

  var ICONS = { info: 1, success: 1, warning: 1, error: 1, question: 1 };
  var THEME_CSS =
    '.swal2-container.sne-swal{' +
      '--swal2-background:var(--sne-surface,#ffffff);--swal2-color:var(--sne-text,#2f1b25);' +
      '--swal2-backdrop:var(--sne-overlay,rgba(20, 0, 10, .45));--swal2-border-radius:var(--sne-radius-lg,12px);' +
      '--swal2-outline:var(--sne-focus-ring,0 0 0 3px rgba(226, 0, 116, .35));' +
      '--swal2-confirm-button-background-color:var(--sne-accent,#e20074);--swal2-confirm-button-color:var(--sne-on-accent,#ffffff);' +
      '--swal2-confirm-button-border-radius:var(--sne-radius-md,8px);' +
      '--swal2-cancel-button-background-color:var(--sne-surface-2,#eef0f6);--swal2-cancel-button-color:var(--sne-text,#2f1b25);' +
      '--swal2-cancel-button-border-radius:var(--sne-radius-md,8px);' +
      '--swal2-deny-button-background-color:var(--sne-danger,#c8102e);--swal2-deny-button-color:#ffffff;' +
      '--swal2-input-border:1px solid var(--sne-border-strong,#c5c9d6);--swal2-input-border-radius:var(--sne-radius-sm,6px);' +
      '--swal2-input-background:var(--sne-surface,#ffffff);' +
      '--swal2-input-focus-border:1px solid var(--sne-accent,#e20074);--swal2-input-focus-box-shadow:var(--sne-focus-ring,0 0 0 3px rgba(226, 0, 116, .35));' +
      '--swal2-validation-message-background:var(--sne-danger-soft,#fde8eb);--swal2-validation-message-color:var(--sne-danger-text,#8a0b20);' +
      '--swal2-timer-progress-bar-background:var(--sne-accent,#e20074);--swal2-close-button-color:var(--sne-text-muted,#5b5f73);' +
      '--swal2-footer-border-color:var(--sne-border,#dde0ea);--swal2-toast-border:1px solid var(--sne-border,#dde0ea);' +
      'z-index:var(--sne-z-dialog,2147483000)}' +
    '.swal2-container.sne-swal .swal2-popup{font-family:var(--sne-ui-font,var(--sne-font-ui,inherit));box-shadow:var(--sne-glass-highlight,inset 0 1px 0 rgba(255,255,255,.8)),var(--sne-shadow-lg,0 18px 48px rgba(0,0,0,.24));' +
      'background:var(--sne-glass-elevated,var(--sne-surface,#ffffff));border:1px solid var(--sne-glass-border,var(--sne-border,#dde0ea));' +
      '-webkit-backdrop-filter:var(--sne-glass-blur,blur(18px) saturate(170%));backdrop-filter:var(--sne-glass-blur,blur(18px) saturate(170%))}' +
    // only real modal backdrops blur the page; a toast's container (which sweetalert also marks backdrop-show) must not
    '.swal2-container.sne-swal.swal2-backdrop-show:not(:has(.swal2-toast)){-webkit-backdrop-filter:var(--sne-overlay-blur,blur(6px));backdrop-filter:var(--sne-overlay-blur,blur(6px))}' +
    '.swal2-container.sne-swal:has(.swal2-toast){-webkit-backdrop-filter:none;backdrop-filter:none;background:transparent}' +
    '.swal2-container.sne-swal .swal2-confirm{background-image:var(--sne-gradient-accent,linear-gradient(180deg,#e12c8a,#e20074));box-shadow:inset 0 1px 0 rgba(255,255,255,.16),var(--sne-shadow-accent,0 4px 14px rgba(226, 0, 116, .22));' +
      'transition:transform var(--sne-dur,180ms) var(--sne-ease-out,ease),box-shadow var(--sne-dur,180ms) ease,filter var(--sne-dur,180ms) ease}' +
    '.swal2-container.sne-swal .swal2-confirm:hover{background-image:var(--sne-gradient-accent,linear-gradient(180deg,#e12c8a,#e20074));transform:var(--sne-lift,translateY(-1px));box-shadow:inset 0 1px 0 rgba(255,255,255,.2),var(--sne-shadow-accent-hover,0 8px 24px rgba(226, 0, 116, .3));filter:brightness(1.08)}' +
    '.swal2-container.sne-swal .swal2-styled:active{transform:var(--sne-press,scale(.98))}' +
    '.swal2-container.sne-swal .swal2-cancel{transition:transform var(--sne-dur,180ms) var(--sne-ease-out,ease),border-color var(--sne-dur-fast,120ms) ease}' +
    '.swal2-container.sne-swal .swal2-cancel:hover{border-color:var(--sne-accent-border,#f7b5d7);transform:var(--sne-lift,translateY(-1px))}' +
    '.swal2-container.sne-swal .swal2-toast{background:var(--sne-glass-elevated,var(--sne-surface,#ffffff));border-left:3px solid var(--sne-accent,#e20074)}' +
    '.swal2-container.sne-swal .swal2-title{font-size:var(--sne-fs-xl,1.25rem);font-weight:var(--sne-fw-semibold,600);color:var(--sne-text,#2f1b25)}' +
    '.swal2-container.sne-swal .swal2-html-container{white-space:pre-wrap;word-break:break-word;font-size:var(--sne-fs-md,14px);color:var(--sne-text-subtle,var(--sne-text,#2f1b25))}' +
    '.swal2-container.sne-swal .swal2-styled{font-weight:var(--sne-fw-semibold,600)}' +
    '.swal2-container.sne-swal .swal2-cancel{border:1px solid var(--sne-border-strong,#c5c9d6)}' +
    '.swal2-container.sne-swal .sne-swal-danger .swal2-confirm{background-color:var(--sne-danger,#c8102e);color:#ffffff}' +
    '.swal2-container.sne-swal .swal2-icon.swal2-info,.swal2-container.sne-swal .swal2-icon.swal2-question{border-color:var(--sne-accent-border,var(--sne-accent,#e20074));color:var(--sne-accent-text,var(--sne-accent,#e20074))}' +
    '.swal2-container.sne-swal .swal2-toast{font-size:var(--sne-fs-sm,13px)}' +
    '.sne-swal-progress{height:8px;border-radius:999px;background:var(--sne-surface-2,#eef0f6);overflow:hidden;margin:14px 0 4px}' +
    '.sne-swal-progress>span{display:block;height:100%;width:0;background:var(--sne-accent,#e20074);transition:width .2s ease}' +
    '.sne-swal-progress.is-running>span{width:35%;animation:sne-swal-run 1.2s ease-in-out infinite}' +
    '.sne-swal-progress-text{margin:0;white-space:pre-wrap;word-break:break-word}' +
    '@keyframes sne-swal-run{from{transform:translateX(-100%)}to{transform:translateX(290%)}}' +
    '@media (prefers-reduced-motion:reduce){.sne-swal-progress.is-running>span{animation:none;width:100%;opacity:.5}' +
      '.swal2-container.sne-swal .swal2-styled,.swal2-container.sne-swal .swal2-styled:hover,.swal2-container.sne-swal .swal2-styled:active{transform:none;transition:none}}' +
    '.swal2-container.sne-swal .sne-swal-danger .swal2-confirm,.swal2-container.sne-swal .sne-swal-danger .swal2-confirm:hover{background-image:none;box-shadow:0 4px 14px rgba(220,38,38,.25)}' +
    '@media (forced-colors:active){.swal2-container.sne-swal .swal2-confirm{background-image:none}}';

  // ── pure helpers (also for tests) ──
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function str(v) { return v == null ? '' : String(v); }
  function norm(o, key) { return (o == null || typeof o !== 'object') ? (function () { var x = {}; x[key || 'text'] = o; return x; })() : o; }
  function iconOf(v, dflt) { return ICONS[v] ? v : dflt; }
  /** options [{value, label}] | {value: label} → a Map with escaped labels (keeps the order) */
  function selectOptions(opts) {
    var m = new Map();
    if (Array.isArray(opts)) { opts.forEach(function (o) { if (o && typeof o === 'object') { m.set(str(o.value), esc(o.label == null ? o.value : o.label)); } else { m.set(str(o), esc(o)); } }); }
    else if (opts && typeof opts === 'object') { Object.keys(opts).forEach(function (k) { m.set(k, esc(opts[k])); }); }
    return m;
  }
  function base(o, extra) {
    var cls = { container: 'sne-swal', popup: 'sne-swal-popup' + (o.danger ? ' sne-swal-danger' : '') };
    var x = { theme: 'light', heightAuto: false, returnFocus: true, customClass: cls, buttonsStyling: true };
    Object.keys(extra || {}).forEach(function (k) { x[k] = extra[k]; });
    if (o.title != null && o.title !== '') { x.titleText = str(o.title); }
    if (o.text != null && o.text !== '') { x.text = str(o.text); }
    return x;
  }
  function alertOptions(o) {
    return base(o, { icon: iconOf(o.icon, undefined), confirmButtonText: esc(o.okLabel || 'OK'),
      timer: o.timer > 0 ? o.timer : undefined, timerProgressBar: o.timer > 0 });
  }
  function confirmOptions(o) {
    return base(o, { icon: iconOf(o.icon, o.danger ? 'warning' : 'question'), showCancelButton: true, reverseButtons: true,
      confirmButtonText: esc(o.okLabel || 'OK'), cancelButtonText: esc(o.cancelLabel || 'Cancel'), focusCancel: !!o.danger,
      allowEnterKey: true });
  }
  function promptOptions(o, validate) {
    var kind = ['text', 'textarea', 'select', 'checkbox'].indexOf(o.input) >= 0 ? o.input : 'text';
    var x = base(o, { input: kind, showCancelButton: true, reverseButtons: true,
      confirmButtonText: esc(o.okLabel || 'OK'), cancelButtonText: esc(o.cancelLabel || 'Cancel') });
    if (kind === 'checkbox') {
      x.inputValue = o.value ? 1 : 0;
      x.inputPlaceholder = esc(o.label || o.placeholder || '');
    } else {
      x.inputValue = str(o.value);
      if (o.placeholder) { x.inputPlaceholder = esc(o.placeholder); }
      if (o.label) { x.inputLabel = esc(o.label); }
    }
    if (kind === 'select') { x.inputOptions = selectOptions(o.options); }
    if (validate) { x.inputValidator = function (v) { var m = validate(kind === 'checkbox' ? !!Number(v) : v); return m ? esc(m) : null; }; }
    return x;
  }
  function promptResult(kind, r) {
    if (!r || !r.isConfirmed) { return null; }
    if (kind === 'checkbox') { return !!Number(r.value); }
    return r.value == null ? '' : String(r.value);
  }
  function toastOptions(o) {
    var icon = iconOf(o.icon || o.kind, 'info');
    var timer = o.timer == null ? (icon === 'error' ? 6000 : 3500) : Number(o.timer) || 0;
    return { toast: true, position: 'top-end', theme: 'light', icon: icon, titleText: str(o.text), showConfirmButton: false,
      showCloseButton: true, closeButtonAriaLabel: 'Close', timer: timer > 0 ? timer : undefined, timerProgressBar: timer > 0,
      // no heightAuto (or any other modal-only option): sweetalert2 warns "incompatible with toasts" for each one
      customClass: { container: 'sne-swal', popup: 'sne-swal-toast' } };
  }

  function create(win) {
    var doc = win.document;
    var modalChain = Promise.resolve(), modalCount = 0, toastQueue = [], toastBusy = false, idleWaiters = [];

    function lib() { var S = win.Swal || win.Sweetalert2; return S && typeof S.fire === 'function' ? S : null; }
    function inLight(t) {
      if (!t) { return true; }
      try { return !t.getRootNode || t.getRootNode() === doc; } catch (e) { return false; }
    }
    function usable(o) {
      var opts = o || {};
      if (opts.noSwal || !lib() || !doc || !doc.body) { return false; }
      return inLight(opts.root || opts.target);
    }
    function ensureCss() {
      if (!doc || !doc.head) { return; }
      if (!doc.querySelector('link[href*="sweetalert2"], style[data-sne-swal-lib]')) {
        if (win.__sneSwalCss) {
          var s = doc.createElement('style'); s.setAttribute('data-sne-swal-lib', ''); s.textContent = win.__sneSwalCss; doc.head.appendChild(s);
        } else if (win.chrome && win.chrome.runtime && win.chrome.runtime.getURL) {
          var l = doc.createElement('link'); l.rel = 'stylesheet'; l.href = win.chrome.runtime.getURL('libs/sweetalert2/sweetalert2.min.css'); l.setAttribute('data-sne-swal-lib', ''); doc.head.appendChild(l);
        }
      }
      if (!doc.querySelector('style[data-sne-dialog]')) {
        var t = doc.createElement('style'); t.setAttribute('data-sne-dialog', ''); t.textContent = THEME_CSS; doc.head.appendChild(t);
      }
    }
    function withTarget(x, o) { var t = o.target || o.root; if (t && t !== doc.body && inLight(t)) { x.target = t; } return x; }

    // modal dialogs run one after another; toasts wait while one is open
    function modal(run) {
      var p = modalChain.then(function () {
        modalCount += 1;
        ensureCss();
        return Promise.resolve().then(run);
      }).then(function (v) { done(); return v; }, function (e) { done(); throw e; });
      function done() { modalCount -= 1; if (!modalCount) { idleWaiters.splice(0).forEach(function (f) { f(); }); nextToast(); } }
      modalChain = p.catch(function () { /* next */ });
      return p;
    }

    // ── kit / native fallbacks ──
    var UI = function () { return win.SNEUI && typeof win.SNEUI.dialog === 'function' ? win.SNEUI : null; };
    function kitDialog(o, actions, body) {
      var ui = UI();
      return ui.dialog({ title: o.title || (o.kind === 'confirm' ? 'Please confirm' : ''), body: body != null ? body : str(o.text), size: 'sm', root: o.root,
        alert: true, actions: actions }).result;
    }
    function fbAlert(o) {
      if (UI()) { return kitDialog(o, [{ label: o.okLabel || 'OK', variant: 'primary', value: true, autofocus: true }]).then(function () {}); }
      try { win.alert(str(o.text || o.title)); } catch (e) { /* none */ }
      return Promise.resolve();
    }
    function fbConfirm(o) {
      if (UI()) {
        return kitDialog({ title: o.title || 'Please confirm', text: o.text, root: o.root, kind: 'confirm' },
          [{ label: o.cancelLabel || 'Cancel', value: false }, { label: o.okLabel || 'OK', variant: o.danger ? 'danger' : 'primary', value: true, autofocus: true }])
          .then(function (v) { return v === true; });
      }
      try { return Promise.resolve(!!win.confirm(str([o.title, o.text].filter(Boolean).join('\n\n')))); } catch (e) { return Promise.resolve(false); }
    }
    function fbPrompt(o) {
      var kind = o.input || 'text', ui = UI();
      if (ui && ui.h) {
        var ctl;
        if (kind === 'checkbox') { ctl = ui.switchInput({ label: str(o.label || o.placeholder), checked: !!o.value }); }
        else if (kind === 'select') {
          ctl = ui.h('select', { className: 'sne-select' });
          selectOptions(o.options).forEach(function (_, k) {
            var lab = Array.isArray(o.options) ? (o.options.filter(function (x) { return str(x && typeof x === 'object' ? x.value : x) === k; })[0]) : null;
            var text = lab && typeof lab === 'object' ? str(lab.label == null ? lab.value : lab.label) : (Array.isArray(o.options) ? k : str(o.options[k]));
            ctl.appendChild(ui.h('option', { value: k, text: text, selected: k === str(o.value) }));
          });
        } else { ctl = ui.h(kind === 'textarea' ? 'textarea' : 'input', { className: kind === 'textarea' ? 'sne-textarea' : 'sne-input', value: str(o.value), placeholder: o.placeholder || null }); }
        var err = ui.h('div', { className: 'sne-error', role: 'alert' });
        var body = ui.h('div', {}, [o.text ? ui.h('p', { text: str(o.text), style: { margin: '0 0 8px', whiteSpace: 'pre-wrap' } }) : null, ctl, err]);
        var value = function () { return kind === 'checkbox' ? !!(ctl.input || ctl).checked : ctl.value; };
        return kitDialog({ title: o.title || '', root: o.root }, [
          { label: o.cancelLabel || 'Cancel', value: null },
          { label: o.okLabel || 'OK', variant: 'primary', value: '__ok', onClick: function () { var m = o.validate && o.validate(value()); if (m) { err.textContent = str(m); return false; } return true; } }
        ], body).then(function (v) { return v === '__ok' ? value() : null; });
      }
      try {
        if (kind === 'checkbox') { return Promise.resolve(!!win.confirm(str(o.label || o.title))); }
        var r = win.prompt(str([o.title, o.text].filter(Boolean).join('\n\n')), str(o.value));
        return Promise.resolve(r == null ? null : String(r));
      } catch (e) { return Promise.resolve(null); }
    }
    function fbToast(o) {
      var ui = win.SNEUI, kind = { error: 'danger', warning: 'warning', success: 'success' }[o.icon || o.kind] || 'info';
      var f = ui && (ui._toastKit || null);
      if (f) { f(str(o.text), { kind: kind, timeout: o.timer, root: o.root }); }
      return Promise.resolve();
    }

    // ── API ──
    function alert(o) {
      var opts = norm(o);
      if (!usable(opts)) { return fbAlert(opts); }
      return modal(function () { return lib().fire(withTarget(alertOptions(opts), opts)); }).then(function () {});
    }
    function confirm(o) {
      var opts = norm(o);
      if (!usable(opts)) { return fbConfirm(opts); }
      return modal(function () { return lib().fire(withTarget(confirmOptions(opts), opts)); }).then(function (r) { return !!(r && r.isConfirmed); });
    }
    function prompt(o) {
      var opts = norm(o, 'title');
      if (!usable(opts)) { return fbPrompt(opts); }
      var x = withTarget(promptOptions(opts, typeof opts.validate === 'function' ? opts.validate : null), opts);
      return modal(function () { return lib().fire(x); }).then(function (r) { return promptResult(x.input, r); });
    }
    function nextToast() {
      if (toastBusy || modalCount || !toastQueue.length) { return; }
      var job = toastQueue.shift();
      toastBusy = true;
      ensureCss();
      var S = lib();
      var x = withTarget(toastOptions(job.o), job.o);
      x.didOpen = function (el) {
        if (!el || !el.addEventListener) { return; }
        el.addEventListener('mouseenter', function () { try { S.stopTimer(); } catch (e) { /* no timer */ } });
        el.addEventListener('mouseleave', function () { try { S.resumeTimer(); } catch (e) { /* no timer */ } });
      };
      Promise.resolve(S.fire(x)).then(fin, fin);
      function fin() { toastBusy = false; job.resolve(); nextToast(); }
    }
    function toast(o, more) {
      var opts = typeof o === 'object' && o !== null ? o : Object.assign({ text: o }, more || {});
      if (!usable(opts)) { return fbToast(opts); }
      if (modalCount) { return fbToast(opts); }     // never replace an open dialog: the kit toast stacks beside it
      return new Promise(function (resolve) { toastQueue.push({ o: opts, resolve: resolve }); nextToast(); });
    }
    function progress(o) {
      var opts = o || {}, closed = false, bar = null, label = null, wrap = null;
      function build() {
        wrap = doc.createElement('div');
        label = doc.createElement('p'); label.className = 'sne-swal-progress-text'; label.textContent = str(opts.text);
        bar = doc.createElement('div'); bar.className = 'sne-swal-progress'; bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
        bar.appendChild(doc.createElement('span'));
        wrap.appendChild(label); wrap.appendChild(bar);
      }
      function set(v, text) {
        if (text != null && label) { label.textContent = str(text); }
        if (!bar) { return; }
        var run = v == null || !isFinite(v);
        bar.classList[run ? 'add' : 'remove']('is-running');
        var pct = run ? null : Math.max(0, Math.min(100, Math.round(Number(v) * 100)));
        if (pct == null) { bar.removeAttribute('aria-valuenow'); bar.firstChild.style.width = ''; } else { bar.setAttribute('aria-valuenow', String(pct)); bar.firstChild.style.width = pct + '%'; }
      }
      var ctl = { update: function (v, text) { opts.value = v; if (text != null) { opts.text = text; } set(v, text); }, close: function () { closed = true; if (usable(opts) && lib().isVisible && lib().isVisible() && wrap && wrap.isConnected) { lib().close(); } else if (ctl._kit) { ctl._kit.close(null); } } };
      build(); set(opts.value, null);
      if (!usable(opts)) {
        var ui = UI();
        if (ui) {
          var acts = opts.onCancel ? [{ label: opts.cancelLabel || 'Cancel', value: 'cancel' }] : [];
          ctl._kit = ui.dialog({ title: opts.title || '', body: wrap, size: 'sm', root: opts.root, closeOnBackdrop: false, actions: acts.length ? acts : [{ label: 'Hide', value: null }] });
          ctl._kit.result.then(function (v) { if (v === 'cancel' && opts.onCancel) { opts.onCancel(); } });
        }
        return ctl;
      }
      modal(function () {
        if (closed) { return null; }
        var x = withTarget(base({ title: opts.title }, { html: wrap, showConfirmButton: false, showCancelButton: !!opts.onCancel,
          cancelButtonText: esc(opts.cancelLabel || 'Cancel'), allowOutsideClick: false, allowEscapeKey: !!opts.onCancel }), opts);
        return lib().fire(x).then(function (r) { if (r && r.dismiss === 'cancel' && opts.onCancel && !closed) { opts.onCancel(); } return r; });
      });
      return ctl;
    }
    function isOpen() { return modalCount > 0 || toastBusy; }
    function close() { var S = lib(); if (S && S.close) { S.close(); } }

    return { alert: alert, confirm: confirm, prompt: prompt, toast: toast, progress: progress, usable: usable, isOpen: isOpen, close: close,
      THEME_CSS: THEME_CSS, _ensureCss: ensureCss };
  }

  var api = { create: create, esc: esc, selectOptions: selectOptions, alertOptions: alertOptions, confirmOptions: confirmOptions,
    promptOptions: promptOptions, promptResult: promptResult, toastOptions: toastOptions, THEME_CSS: THEME_CSS };
  if (typeof window !== 'undefined' && window.document && !window.SNEDialog) { window.SNEDialog = create(window); }
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof self !== 'undefined' ? self : this);
