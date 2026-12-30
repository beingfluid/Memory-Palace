/**
 * SNE UI kit — tiny DOM helpers for the extension's pages and shadow-DOM panels (see docs/ui-kit.md).
 * Styles: shared/sne-ui.css (pages link it; shadow roots get it with SNEUI.injectStyles(root), which uses the text
 * in shared/sne-ui-css.js when that is loaded, else a <link> to the extension file).
 *
 * Rules: text goes in with textContent / text nodes only — h() refuses innerHTML / outerHTML / html; event props are
 * onClick, onInput, onKeydown …; every widget works with the keyboard (Tab, arrows, Enter / Space, Esc).
 *
 *   SNEUI.h(tag, props, children)        element builder ('svg' / 'path' … get the SVG namespace)
 *   SNEUI.button(label, opts)            .sne-btn (variant primary | secondary | soft | ghost | danger, size sm | lg, icon, loading)
 *   SNEUI.tabs({items, active, onChange, variant})          roving tabindex, ← → Home End
 *   SNEUI.bindTabKeys(tablist, {onSelect})                  the same keys for tabs already in the page
 *   SNEUI.segmented({items, value, onChange})
 *   SNEUI.menu(anchor, items, opts)      positioned popup menu, ↑ ↓ Home End Enter Esc, closes on outside click
 *   SNEUI.dialog({title, body, actions, sheet, size})       modal with a focus trap; Esc / ✕ → null; .result Promise
 *   SNEUI.confirm(text, opts)            Promise<boolean>
 *   SNEUI.toast(text, {kind, timeout})   kind info | success | warning | danger
 *   SNEUI.switchInput({label, checked, onChange})  SNEUI.field({label, control, help, error})
 *   SNEUI.table({columns, rows})  SNEUI.empty({icon, title, text, actions})  SNEUI.badge(text, kind)  SNEUI.icon(name)
 *   SNEUI.theme.get / set / apply / cycle / resolved / onChange   localStorage 'sne-ui-theme' = system | light | dark
 *   SNEUI.density.get / set / apply / onChange   localStorage 'sne-ui-density' (+ chrome.storage.local 'sne_ui_density')
 *                                        = compact | comfortable | spacious → <html data-density> (token overrides in sne-ui.css)
 *   SNEUI.injectStyles(root)             the kit's CSS into a ShadowRoot (or a document)
 * A page that sets <html data-sne-ui="app"> gets SNEUI.theme.apply() as soon as this file loads (no flash).
 * Every extension page (chrome-extension: origin) and every data-sne-ui="app" page gets SNEUI.density.apply() then too;
 * content scripts never touch the host page's <html>.
 * Pure helpers (normalizeTheme, resolveTheme, nextTheme, placeMenu) and create(window) are module.exports for tests.
 */
(function (root) {
  'use strict';

  var THEME_KEY = 'sne-ui-theme';
  var THEMES = ['system', 'light', 'dark'];
  var DENSITY_KEY = 'sne-ui-density';
  var DENSITY_STORE = 'sne_ui_density';
  var DENSITIES = ['compact', 'comfortable', 'spacious'];
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var SVG_TAGS = { svg: 1, path: 1, circle: 1, rect: 1, line: 1, polyline: 1, polygon: 1, g: 1, ellipse: 1, defs: 1, title: 1 };
  var FORBIDDEN = { innerHTML: 1, outerHTML: 1, html: 1, insertAdjacentHTML: 1, srcdoc: 1 };
  // bundled inline icons (16 × 16, stroke = currentColor)
  var ICONS = {
    sun: ['circle:8,8,3', 'M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1'],
    moon: ['M13.2 9.6A5.6 5.6 0 016.4 2.8a5.6 5.6 0 106.8 6.8z'],
    monitor: ['M2 3h12v8H2zM6 14h4M8 11v3'],
    settings: ['circle:8,8,2.2', 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'],
    search: ['circle:7,7,4.5', 'M10.4 10.4L14 14'],
    close: ['M4 4l8 8M12 4l-8 8'],
    check: ['M3.5 8.5l3 3 6-7'],
    chevronDown: ['M4 6l4 4 4-4'],
    chevronRight: ['M6 4l4 4-4 4'],
    plus: ['M8 3v10M3 8h10'],
    info: ['circle:8,8,6.2', 'M8 7.2v4M8 4.9v.1'],
    alert: ['M8 2l6.5 11.5h-13zM8 6.5v3.2M8 11.6v.1']
  };

  // ── pure helpers ──────────────────────────────────────────────────────────────────────────────────
  function normalizeTheme(v) { return THEMES.indexOf(v) >= 0 ? v : 'system'; }
  function resolveTheme(pref, prefersDark) {
    var p = normalizeTheme(pref);
    return p === 'system' ? (prefersDark ? 'dark' : 'light') : p;
  }
  function normalizeDensity(v) { return DENSITIES.indexOf(v) >= 0 ? v : 'comfortable'; }
  function nextTheme(pref) { return THEMES[(THEMES.indexOf(normalizeTheme(pref)) + 1) % THEMES.length]; }
  /** Where a menu of size {width, height} goes under an anchor rect, flipped above / clamped into the viewport. */
  function placeMenu(rect, size, viewport, gap) {
    var g = gap == null ? 4 : gap, m = 6;
    var w = size.width || 0, hgt = size.height || 0, vw = viewport.width || 0, vh = viewport.height || 0;
    var left = rect.left;
    if (left + w > vw - m) { left = Math.max(m, Math.min(rect.right - w, vw - m - w)); }
    left = Math.max(m, left);
    var top = rect.bottom + g;
    if (top + hgt > vh - m && rect.top - g - hgt >= m) { top = rect.top - g - hgt; }
    else if (top + hgt > vh - m) { top = Math.max(m, vh - m - hgt); }
    return { left: Math.round(left), top: Math.round(top) };
  }

  // ── the DOM part, bound to a window ───────────────────────────────────────────────────────────────
  function create(win) {
    var doc = win.document, uid = 0, sheetCache = null;

    function nextId(p) { uid += 1; return (p || 'sne-ui') + '-' + uid; }

    function append(el, c) {
      if (c == null || c === false || c === true) { return; }
      if (Array.isArray(c)) { for (var i = 0; i < c.length; i++) { append(el, c[i]); } return; }
      if (typeof c === 'string' || typeof c === 'number') { el.appendChild(doc.createTextNode(String(c))); return; }
      el.appendChild(c);
    }

    /** h('button', {className, text, onClick, aria: {label}, dataset: {x}, style: {…}}, [children]) */
    function h(tag, props, children) {
      var isSvg = !!SVG_TAGS[tag];
      var el = isSvg && doc.createElementNS ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag);
      var p = props || {};
      Object.keys(p).forEach(function (k) {
        var v = p[k];
        if (FORBIDDEN[k]) { throw new Error('SNEUI.h: "' + k + '" is not allowed — use text / children'); }
        if (v == null || v === false && k !== 'checked' && k !== 'disabled' && k !== 'hidden' && k !== 'selected') { return; }
        if (/^on[A-Z]/.test(k) && typeof v === 'function') { el.addEventListener(k.slice(2).toLowerCase(), v); return; }
        if (k === 'text') { el.textContent = String(v); return; }
        if (k === 'className' || k === 'class') { if (isSvg) { el.setAttribute('class', v); } else { el.className = v; } return; }
        if (k === 'style') {
          if (typeof v === 'string') { el.setAttribute('style', v); } else { Object.keys(v).forEach(function (s) { if (s.indexOf('--') === 0) { el.style.setProperty(s, v[s]); } else { el.style[s] = v[s]; } }); }
          return;
        }
        if (k === 'dataset') { Object.keys(v).forEach(function (d) { el.setAttribute('data-' + d.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }), String(v[d])); }); return; }
        if (k === 'aria') { Object.keys(v).forEach(function (a) { if (v[a] != null) { el.setAttribute('aria-' + a, String(v[a])); } }); return; }
        if (k === 'attrs') { Object.keys(v).forEach(function (a) { if (FORBIDDEN[a] || /^on/i.test(a)) { throw new Error('SNEUI.h: attribute "' + a + '" is not allowed'); } if (v[a] != null) { el.setAttribute(a, String(v[a])); } }); return; }
        if (/^on/i.test(k)) { throw new Error('SNEUI.h: event props must be functions (' + k + ')'); }
        if (isSvg) { el.setAttribute(k, String(v)); return; }
        if (k === 'htmlFor') { el.htmlFor = v; return; }
        if (k in el && typeof el[k] !== 'function') { el[k] = v; } else { el.setAttribute(k, v === true ? '' : String(v)); }
      });
      append(el, children);
      return el;
    }

    function icon(name, opts) {
      var parts = ICONS[name];
      if (!parts) { return null; }
      var o = opts || {}, sz = o.size || 16;
      var s = h('svg', { width: sz, height: sz, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false' });
      parts.forEach(function (d) {
        var m = /^circle:([\d.]+),([\d.]+),([\d.]+)$/.exec(d);
        s.appendChild(m ? h('circle', { cx: m[1], cy: m[2], r: m[3], stroke: 'currentColor', 'stroke-width': o.stroke || 1.5 })
          : h('path', { d: d, stroke: 'currentColor', 'stroke-width': o.stroke || 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      });
      return s;
    }

    function setLoading(btn, on) {
      if (!btn) { return; }
      if (on) { btn.setAttribute('aria-busy', 'true'); btn.disabled = true; } else { btn.removeAttribute('aria-busy'); btn.disabled = false; }
    }

    /** button('Save', {variant: 'primary', size: 'sm', icon: 'check' | node, onClick, title, id, type}) */
    function button(label, opts) {
      var o = opts || {};
      var cls = 'sne-btn' + (o.variant ? ' sne-btn--' + o.variant : '') + (o.size ? ' sne-btn--' + o.size : '') +
        (o.block ? ' sne-btn--block' : '') + (!label && o.icon ? ' sne-btn--icon' : '') + (o.className ? ' ' + o.className : '');
      var ic = typeof o.icon === 'string' ? icon(o.icon) : o.icon;
      var b = h('button', { type: o.type || 'button', className: cls, id: o.id, title: o.title, disabled: !!o.disabled,
        aria: { label: !label ? (o.ariaLabel || o.title) : o.ariaLabel } }, [ic, label ? h('span', { text: label }) : null]);
      if (o.onClick) { b.addEventListener('click', o.onClick); }
      if (o.loading) { setLoading(b, true); }
      return b;
    }

    function badge(text, kind, pill) {
      return h('span', { className: 'sne-badge' + (kind ? ' sne-badge--' + kind : '') + (pill ? ' sne-badge--pill' : ''), text: text });
    }

    // ── focus helpers ──
    function rootOf(node) { return node && node.getRootNode ? node.getRootNode() : doc; }
    function activeEl(node) { var r = rootOf(node); return (r && r.activeElement) || doc.activeElement || null; }
    function isFocusable(el) {
      if (!el || el.nodeType !== 1 || el.disabled) { return false; }
      var tab = el.getAttribute('tabindex');
      if (tab === '-1') { return false; }
      var t = String(el.tagName || '').toLowerCase();
      if (t === 'a') { return el.hasAttribute('href'); }
      if (t === 'input') { return el.type !== 'hidden'; }
      return t === 'button' || t === 'select' || t === 'textarea' || tab != null;
    }
    /** focusable descendants in document order (walks the tree; hidden subtrees skipped) */
    function focusables(node) {
      var out = [];
      (function walk(n) {
        var kids = n.children || [];
        for (var i = 0; i < kids.length; i++) {
          var k = kids[i];
          if (k.hidden || (k.getAttribute && k.getAttribute('aria-hidden') === 'true')) { continue; }
          if (isFocusable(k)) { out.push(k); }
          walk(k);
        }
      })(node);
      return out;
    }
    function focus(el) { if (el && el.focus) { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } } }

    /** Arrow keys over a list of elements: returns the index to go to, or -1 */
    function keyIndex(key, cur, n, vertical) {
      var next = vertical ? 'ArrowDown' : 'ArrowRight', prev = vertical ? 'ArrowUp' : 'ArrowLeft';
      if (key === next) { return (cur + 1) % n; }
      if (key === prev) { return (cur - 1 + n) % n; }
      if (key === 'Home') { return 0; }
      if (key === 'End') { return n - 1; }
      return -1;
    }

    // ── tabs ──
    /** tabs({items: [{id, label, icon, count, panel}], active, onChange(id), variant: 'pill', label}) → {el, select, value} */
    function tabs(o) {
      var opts = o || {}, items = opts.items || [], btns = [], current = null;
      var list = h('div', { className: 'sne-tabs' + (opts.variant === 'pill' ? ' sne-tabs--pill' : ''), role: 'tablist', aria: { label: opts.label } });
      function select(id, silent) {
        current = id;
        btns.forEach(function (b, i) {
          var on = items[i].id === id;
          b.setAttribute('aria-selected', on ? 'true' : 'false');
          b.tabIndex = on ? 0 : -1;
          if (items[i].panel) { items[i].panel.hidden = !on; }
        });
        if (!silent && opts.onChange) { opts.onChange(id); }
      }
      items.forEach(function (it, i) {
        var b = h('button', { type: 'button', className: 'sne-tab', role: 'tab', id: it.tabId || nextId('sne-tab'), dataset: { tab: it.id } }, [
          typeof it.icon === 'string' ? icon(it.icon) : it.icon, h('span', { text: it.label }),
          it.count != null ? h('span', { className: 'sne-tab__count', text: String(it.count) }) : null]);
        if (it.panel) {
          if (!it.panel.id) { it.panel.id = nextId('sne-tabpanel'); }
          b.setAttribute('aria-controls', it.panel.id);
          it.panel.setAttribute('role', 'tabpanel');
          it.panel.setAttribute('aria-labelledby', b.id);
          if (!it.panel.hasAttribute('tabindex')) { it.panel.setAttribute('tabindex', '0'); }
        }
        b.addEventListener('click', function () { select(it.id); });
        b.addEventListener('keydown', function (e) {
          var j = keyIndex(e.key, i, btns.length, false);
          if (j < 0) { return; }
          e.preventDefault();
          focus(btns[j]);
          select(items[j].id);
        });
        btns.push(b);
        list.appendChild(b);
      });
      if (items.length) { select(opts.active != null ? opts.active : items[0].id, true); }
      return { el: list, select: function (id) { select(id); }, value: function () { return current; } };
    }

    /** Keyboard for tabs already in the markup: role=tab buttons inside `tablist` (← → Home End, roving tabindex). */
    function bindTabKeys(tablist, o) {
      var opts = o || {}, sel = opts.selector || '[role="tab"]';
      function all() { return Array.prototype.slice.call(tablist.querySelectorAll(sel)); }
      function sync() { all().forEach(function (b) { b.tabIndex = b.getAttribute('aria-selected') === 'true' ? 0 : -1; }); }
      tablist.addEventListener('keydown', function (e) {
        var bs = all(), i = bs.indexOf(e.target);
        if (i < 0) { return; }
        var j = keyIndex(e.key, i, bs.length, !!opts.vertical);
        if (j < 0) { return; }
        e.preventDefault();
        focus(bs[j]);
        if (opts.onSelect) { opts.onSelect(bs[j]); } else { bs[j].click(); }
        sync();
      });
      tablist.addEventListener('click', function () { setTimeout(sync, 0); });
      sync();
      return { sync: sync };
    }

    // ── segmented ──
    function segmented(o) {
      var opts = o || {}, value = opts.value, btns = [];
      var wrap = h('div', { className: 'sne-segmented', role: 'group', aria: { label: opts.label } });
      function set(v, silent) {
        value = v;
        btns.forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-value') === String(v) ? 'true' : 'false'); });
        if (!silent && opts.onChange) { opts.onChange(v); }
      }
      (opts.items || []).forEach(function (it, i) {
        var b = h('button', { type: 'button', title: it.title, dataset: { value: it.value }, aria: { label: it.ariaLabel } },
          [typeof it.icon === 'string' ? icon(it.icon) : it.icon, it.label ? h('span', { text: it.label }) : null]);
        b.addEventListener('click', function () { set(it.value); });
        b.addEventListener('keydown', function (e) {
          var j = keyIndex(e.key, i, btns.length, false);
          if (j < 0) { return; }
          e.preventDefault(); focus(btns[j]); btns[j].click();
        });
        btns.push(b); wrap.appendChild(b);
      });
      set(value, true);
      return { el: wrap, set: function (v) { set(v, true); }, value: function () { return value; } };
    }

    // ── menu ──
    var openMenu = null;
    /** menu(anchor, [{label, icon, hint, onSelect, disabled, danger} | {separator: true} | {header: 'Text'}], {root, label}) → {el, close} */
    function menu(anchor, items, o) {
      var opts = o || {};
      if (openMenu) { openMenu.close(); }
      var host = opts.root || doc.body, entries = [];
      var el = h('div', { className: 'sne-menu sne-root', role: 'menu', aria: { label: opts.label } });
      (items || []).forEach(function (it) {
        if (!it) { return; }
        if (it.separator) { el.appendChild(h('div', { className: 'sne-menu__sep', role: 'separator' })); return; }
        if (it.header) { el.appendChild(h('div', { className: 'sne-menu__label', text: it.header })); return; }
        var b = h('button', { type: 'button', className: 'sne-menu__item' + (it.danger ? ' sne-menu__item--danger' : ''), role: 'menuitem', tabIndex: -1, title: it.title },
          [h('span', { className: 'sne-menu__icon', aria: { hidden: 'true' } }, typeof it.icon === 'string' ? (icon(it.icon) || it.icon) : it.icon),
            h('span', { className: 'sne-menu__text', text: it.label }), it.hint ? h('span', { className: 'sne-menu__hint', text: it.hint }) : null]);
        if (it.disabled) { b.setAttribute('aria-disabled', 'true'); }
        b.addEventListener('click', function (e) {
          e.preventDefault();
          if (it.disabled) { return; }
          close();
          if (it.onSelect) { it.onSelect(it); }
        });
        entries.push(b);
        el.appendChild(b);
      });
      function move(i) { if (entries.length) { focus(entries[i]); } }
      el.addEventListener('keydown', function (e) {
        var i = entries.indexOf(activeEl(el));
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
        if (e.key === 'Tab') { close(false); return; }
        var j = keyIndex(e.key, i < 0 ? -1 : i, entries.length, true);
        if (i < 0 && e.key === 'ArrowUp') { j = entries.length - 1; }
        if (j >= 0) { e.preventDefault(); move(j); }
      });
      function outside(e) { if (!el.contains(e.target) && !(anchor && anchor.contains && anchor.contains(e.target))) { close(false); } }
      function close(refocus) {
        if (!el.parentNode) { return; }
        el.parentNode.removeChild(el);
        doc.removeEventListener('mousedown', outside, true);
        if (anchor && anchor.setAttribute) { anchor.setAttribute('aria-expanded', 'false'); }
        if (openMenu && openMenu.el === el) { openMenu = null; }
        if (refocus !== false && anchor) { focus(anchor); }
        if (opts.onClose) { opts.onClose(); }
      }
      host.appendChild(el);
      if (anchor && anchor.setAttribute) { anchor.setAttribute('aria-haspopup', 'menu'); anchor.setAttribute('aria-expanded', 'true'); }
      if (anchor && anchor.getBoundingClientRect && el.getBoundingClientRect) {
        var r = anchor.getBoundingClientRect(), s = el.getBoundingClientRect();
        var p = placeMenu(r, { width: s.width, height: s.height }, { width: win.innerWidth || 0, height: win.innerHeight || 0 });
        el.style.left = p.left + 'px';
        el.style.top = p.top + 'px';
      }
      doc.addEventListener('mousedown', outside, true);
      move(0);
      openMenu = { el: el, close: close };
      return openMenu;
    }

    // ── dialog ──
    /** dialog({title, body, actions: [{label, variant, value, onClick, autofocus}], sheet, size, closeOnBackdrop, root, onClose}) */
    function dialog(o) {
      var opts = o || {}, host = opts.root || doc.body, prev = activeEl(host), done = false, resolveFn;
      var titleId = nextId('sne-dialog-title');
      var result = new Promise(function (r) { resolveFn = r; });
      var closeBtn = button('', { variant: 'ghost', size: 'sm', icon: 'close', title: 'Close', className: 'sne-dialog__close' });
      var body = h('div', { className: 'sne-dialog__body' });
      append(body, typeof opts.body === 'string' ? h('p', { text: opts.body, style: { margin: '0', whiteSpace: 'pre-wrap' } }) : opts.body);
      var footer = h('div', { className: 'sne-dialog__footer' });
      var first = null;
      (opts.actions || [{ label: 'Close', variant: 'primary', value: null }]).forEach(function (a) {
        var b = button(a.label, { variant: a.variant || 'secondary', id: a.id });
        b.addEventListener('click', function () {
          if (a.onClick && a.onClick(api) === false) { return; }
          close(a.value !== undefined ? a.value : a.label);
        });
        if (a.autofocus || (!first && a.variant === 'primary')) { first = b; }
        footer.appendChild(b);
      });
      // macOS traffic lights (the kit's .sne-mac__light): red closes; a modal dialog has no minimise / full screen
      // (greyed). The ✕ button stays in the DOM (hidden) for keyboard users / tests.
      var header = null;
      if (opts.title) {
        header = h('div', { className: 'sne-dialog__header' }, [h('h2', { className: 'sne-dialog__title', id: titleId, text: opts.title }), closeBtn]);
        if (opts.macLights !== false) {
          var mbar = macBar('', { onClose: function () { close(null); } });
          var lights = (mbar.childNodes || mbar.children || [])[0];
          if (lights && header.insertBefore) {
            if (lights.style) { lights.style.marginRight = '6px'; }
            header.insertBefore(lights, (header.childNodes || [])[0] || null);
            closeBtn.hidden = true;
          }
        }
      }
      var box = h('div', { className: 'sne-dialog sne-root' + (opts.sheet ? ' sne-dialog--sheet' : '') + (opts.size ? ' sne-dialog--' + opts.size : ''),
        role: opts.alert ? 'alertdialog' : 'dialog', tabIndex: -1, aria: { modal: 'true', labelledby: opts.title ? titleId : null, label: opts.title ? null : (opts.label || 'Dialog') } }, [
        header, body, footer]);
      var backdrop = h('div', { className: 'sne-dialog-backdrop' + (opts.sheet ? ' sne-dialog-backdrop--sheet' : '') }, [box]);
      closeBtn.addEventListener('click', function () { close(null); });
      backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop && opts.closeOnBackdrop !== false) { close(null); } });
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(null); return; }
        if (e.key !== 'Tab') { return; }
        var f = focusables(box);
        if (!f.length) { e.preventDefault(); focus(box); return; }
        var a = activeEl(box), i = f.indexOf(a);
        if (e.shiftKey && (i <= 0)) { e.preventDefault(); focus(f[f.length - 1]); }
        else if (!e.shiftKey && (i === f.length - 1 || i < 0)) { e.preventDefault(); focus(f[0]); }
      });
      function close(value) {
        if (done) { return; }
        done = true;
        if (backdrop.parentNode) { backdrop.parentNode.removeChild(backdrop); }
        if (prev && prev !== doc.body) { focus(prev); }
        if (opts.onClose) { opts.onClose(value); }
        resolveFn(value);
      }
      host.appendChild(backdrop);
      var start = first || focusables(body)[0] || focusables(footer)[0] || box;
      focus(start);
      var api = { el: box, backdrop: backdrop, body: body, footer: footer, close: close, result: result };
      return api;
    }

    /** SNEDialog (shared/sne-dialog.js, sweetalert2) when the page loaded it and the target is in the light DOM */
    function dialogEngine(opts) {
      var D = win.SNEDialog;
      return D && typeof D.usable === 'function' && !opts.noSwal && D.usable({ root: opts.root }) ? D : null;
    }
    function confirmDialog(text, o) {
      var opts = o || {}, D = dialogEngine(opts);
      if (D) {
        return D.confirm({ title: opts.title || 'Please confirm', text: text, danger: !!opts.danger, okLabel: opts.okLabel, cancelLabel: opts.cancelLabel, root: opts.root });
      }
      return dialog({
        title: opts.title || 'Please confirm', body: text, size: 'sm', root: opts.root, alert: true,
        actions: [{ label: opts.cancelLabel || 'Cancel', value: false }, { label: opts.okLabel || 'OK', variant: opts.danger ? 'danger' : 'primary', value: true, autofocus: true }]
      }).result.then(function (v) { return v === true; });
    }

    // ── toast ──
    var SWAL_ICON = { info: 'info', success: 'success', warning: 'warning', danger: 'error' };
    function toast(text, o) {
      var opts = o || {}, D = opts.action ? null : dialogEngine(opts);   // toasts with an action button stay kit toasts
      if (D) {
        var p = D.toast({ text: text, icon: SWAL_ICON[opts.kind] || 'info', timer: opts.timeout, root: opts.root });
        return { el: null, close: function () { if (D.close) { D.close(); } }, done: p };
      }
      return toastKit(text, opts);
    }
    function toastKit(text, o) {
      var opts = o || {}, host = opts.root || doc.body, kind = opts.kind || 'info';
      var region = null, kids = host.children || [];
      for (var i = 0; i < kids.length; i++) { if (kids[i].classList && kids[i].classList.contains('sne-toast-region')) { region = kids[i]; } }
      if (!region) { region = h('div', { className: 'sne-toast-region sne-root', aria: { live: 'polite' } }); host.appendChild(region); }
      var t = h('div', { className: 'sne-toast sne-toast--' + kind, role: kind === 'danger' ? 'alert' : 'status' }, [h('span', { className: 'sne-toast__text', text: text })]);
      var timer = null;
      function close() { if (timer) { clearTimeout(timer); } if (t.parentNode) { t.parentNode.removeChild(t); } }
      if (opts.action) { t.appendChild(button(opts.action.label, { variant: 'ghost', size: 'sm', onClick: function () { close(); opts.action.onClick(); } })); }
      t.appendChild(h('button', { type: 'button', className: 'sne-toast__close', text: '✕', title: 'Dismiss', aria: { label: 'Dismiss' }, onClick: close }));
      region.appendChild(t);
      var ms = opts.timeout == null ? (kind === 'danger' ? 6000 : 3500) : opts.timeout;
      if (ms > 0) { timer = setTimeout(close, ms); }
      return { el: t, close: close };
    }

    // ── form bits ──
    function switchInput(o) {
      var opts = o || {};
      var input = h('input', { type: 'checkbox', className: 'sne-switch__input', id: opts.id, checked: !!opts.checked, disabled: !!opts.disabled, role: 'switch' });
      if (opts.onChange) { input.addEventListener('change', function () { opts.onChange(input.checked, input); }); }
      var lab = h('label', { className: 'sne-switch' + (opts.className ? ' ' + opts.className : ''), title: opts.title },
        [opts.label ? h('span', { className: 'sne-switch__label', text: opts.label }) : null, input, h('span', { className: 'sne-switch__track', aria: { hidden: 'true' } })]);
      lab.input = input;
      return lab;
    }
    function field(o) {
      var opts = o || {}, ctl = opts.control, id = ctl && (ctl.id || (ctl.id = nextId('sne-field')));
      var help = opts.help ? h('div', { className: 'sne-help', id: id + '-help', text: opts.help }) : null;
      var err = opts.error ? h('div', { className: 'sne-error', id: id + '-error', role: 'alert', text: opts.error }) : null;
      if (ctl && (help || err)) { ctl.setAttribute('aria-describedby', [help && help.id, err && err.id].filter(Boolean).join(' ')); }
      if (ctl && err) { ctl.setAttribute('aria-invalid', 'true'); }
      return h('div', { className: 'sne-field' + (err ? ' sne-field--invalid' : '') }, [
        opts.label ? h('label', { className: 'sne-label', htmlFor: id, text: opts.label }) : null, ctl, help, err]);
    }

    /** table({columns: [{key, label, align: 'num', render(row) → node | text}], rows, zebra, compact, empty}) */
    function table(o) {
      var opts = o || {}, cols = opts.columns || [], rows = opts.rows || [];
      var thead = h('thead', {}, [h('tr', {}, cols.map(function (c) { return h('th', { scope: 'col', className: c.align === 'num' ? 'sne-num' : null, text: c.label || c.key }); }))]);
      var tbody = h('tbody');
      if (!rows.length && opts.empty) {
        tbody.appendChild(h('tr', {}, [h('td', { colSpan: cols.length || 1 }, [empty({ title: opts.empty, size: 'sm' })])]));
      }
      rows.forEach(function (r) {
        tbody.appendChild(h('tr', {}, cols.map(function (c) {
          var v = c.render ? c.render(r) : r[c.key];
          return h('td', { className: c.align === 'num' ? 'sne-num' : null }, v == null ? '' : (typeof v === 'object' ? v : String(v)));
        })));
      });
      var t = h('table', { className: 'sne-table' + (opts.zebra ? ' sne-table--zebra' : '') + (opts.compact ? ' sne-table--compact' : '') + (opts.hover ? ' sne-table--hover' : '') }, [thead, tbody]);
      return h('div', { className: 'sne-table-wrap', style: opts.maxHeight ? { maxHeight: opts.maxHeight } : null }, [t]);
    }

    function empty(o) {
      var opts = o || {};
      return h('div', { className: 'sne-empty' + (opts.size === 'sm' ? ' sne-empty--sm' : '') }, [
        opts.icon ? h('div', { className: 'sne-empty__icon', aria: { hidden: 'true' } }, typeof opts.icon === 'string' ? (icon(opts.icon) || opts.icon) : opts.icon) : null,
        opts.title ? h('p', { className: 'sne-empty__title', text: opts.title }) : null,
        opts.text ? h('p', { className: 'sne-empty__text', text: opts.text }) : null,
        opts.actions ? h('div', { className: 'sne-cluster' }, opts.actions) : null]);
    }

    // ── theme ──
    var themeListeners = [], mql = null;
    function prefersDark() {
      try { if (!mql && win.matchMedia) { mql = win.matchMedia('(prefers-color-scheme: dark)'); } return !!(mql && mql.matches); } catch (e) { return false; }
    }
    var theme = {
      KEY: THEME_KEY,
      get: function () { try { return normalizeTheme(win.localStorage.getItem(THEME_KEY)); } catch (e) { return 'system'; } },
      resolved: function (pref) { return resolveTheme(pref == null ? theme.get() : pref, prefersDark()); },
      /** set data-theme on <html> (or the given element, e.g. a shadow host) */
      apply: function (el) {
        var target = el || doc.documentElement, pref = theme.get();
        if (!target || !target.setAttribute) { return pref; }
        target.setAttribute('data-theme', resolveTheme(pref, prefersDark()));
        target.setAttribute('data-theme-pref', pref);
        return pref;
      },
      set: function (v) {
        var p = normalizeTheme(v);
        try { win.localStorage.setItem(THEME_KEY, p); } catch (e) { /* no storage */ }
        theme.apply();
        themeListeners.forEach(function (f) { try { f(p, theme.resolved(p)); } catch (e) { /* listener */ } });
        return p;
      },
      cycle: function () { return theme.set(nextTheme(theme.get())); },
      onChange: function (fn) { themeListeners.push(fn); },
      label: function (pref) { var p = normalizeTheme(pref == null ? theme.get() : pref); return p === 'system' ? 'System theme' : p === 'dark' ? 'Dark theme' : 'Light theme'; },
      icon: function (pref) { var p = normalizeTheme(pref == null ? theme.get() : pref); return icon(p === 'system' ? 'monitor' : p === 'dark' ? 'moon' : 'sun'); }
    };
    try {
      if (win.addEventListener) {
        // only pages that opted in (<html data-sne-ui="app">) or that the kit already themed — never a host page's own <html>
        win.addEventListener('storage', function (e) {
          if (e.key !== THEME_KEY) { return; }
          var de = doc.documentElement;
          if (de && de.getAttribute && (de.getAttribute('data-sne-ui') === 'app' || de.hasAttribute('data-theme-pref'))) { theme.apply(); }
          themeListeners.forEach(function (f) { f(theme.get(), theme.resolved()); });
        });
      }
      if (prefersDark() !== null && mql && mql.addEventListener) { mql.addEventListener('change', function () { if (theme.get() === 'system' && doc.documentElement.hasAttribute('data-theme')) { theme.apply(); } }); }
    } catch (e) { /* no media queries */ }

    // ── density (compact / comfortable / spacious) ──
    var densityListeners = [];
    function ownPage() {
      try {
        var de = doc.documentElement;
        if (de && de.getAttribute && de.getAttribute('data-sne-ui') === 'app') { return true; }
        return !!(win.location && /^(chrome|moz)-extension:$/.test(win.location.protocol));
      } catch (e) { return false; }
    }
    function chromeLocal() {
      try { return win.chrome && win.chrome.storage && win.chrome.storage.local ? win.chrome.storage.local : null; } catch (e) { return null; }
    }
    var density = {
      KEY: DENSITY_KEY,
      STORE_KEY: DENSITY_STORE,
      VALUES: DENSITIES.slice(),
      get: function () { try { return normalizeDensity(win.localStorage.getItem(DENSITY_KEY)); } catch (e) { return 'comfortable'; } },
      /** data-density on <html> (or the given element, e.g. a shadow host) */
      apply: function (el) {
        var target = el || doc.documentElement, v = density.get();
        if (target && target.setAttribute) { target.setAttribute('data-density', v); }
        return v;
      },
      /** saves in this browser (localStorage for the first paint, chrome.storage.local for every page / the next start) */
      set: function (v, opts) {
        var d = normalizeDensity(v);
        try { win.localStorage.setItem(DENSITY_KEY, d); } catch (e) { /* no storage */ }
        var cs = chromeLocal();
        if (cs && !(opts && opts.local)) { try { var o = {}; o[DENSITY_STORE] = d; cs.set(o, function () { void (win.chrome.runtime && win.chrome.runtime.lastError); }); } catch (e) { /* orphaned */ } }
        if (doc.documentElement && (ownPage() || doc.documentElement.hasAttribute('data-density'))) { density.apply(); }
        densityListeners.forEach(function (f) { try { f(d); } catch (e) { /* listener */ } });
        return d;
      },
      onChange: function (fn) { densityListeners.push(fn); },
      label: function (v) { var d = normalizeDensity(v == null ? density.get() : v); return d === 'compact' ? 'Compact' : d === 'spacious' ? 'Spacious' : 'Comfortable'; }
    };
    try {
      if (win.addEventListener) {
        win.addEventListener('storage', function (e) {
          if (e.key !== DENSITY_KEY) { return; }
          if (ownPage()) { density.apply(); }
          densityListeners.forEach(function (f) { f(density.get()); });
        });
      }
      // chrome.storage is the setting that counts (Options writes it); bring localStorage in line when they differ
      // only on our own pages (a content script, or a test window, never reaches chrome.storage from here)
      var cs0 = ownPage() ? chromeLocal() : null;
      if (cs0) {
        cs0.get(DENSITY_STORE, function (d) {
          var v = d && d[DENSITY_STORE];
          if (v && normalizeDensity(v) !== density.get()) { density.set(v, { local: true }); }
        });
        if (win.chrome.storage.onChanged) {
          win.chrome.storage.onChanged.addListener(function (ch, area) {
            if (area === 'local' && ch[DENSITY_STORE] && ch[DENSITY_STORE].newValue && normalizeDensity(ch[DENSITY_STORE].newValue) !== density.get()) {
              density.set(ch[DENSITY_STORE].newValue, { local: true });
            }
          });
        }
      }
    } catch (e) { /* no storage */ }

    // ── styles into shadow roots ──
    function cssText() { return (root && root.SNEUI_CSS) || (win.SNEUI_CSS) || ''; }
    function injectStyles(target) {
      var t = target || doc;
      if (t.__sneUiStyled) { return t; }
      var text = cssText(), into = t.head || t;
      if (t === doc && doc.querySelector && doc.querySelector('link[href$="sne-ui.css"], style[data-sne-ui]')) { t.__sneUiStyled = true; return t; }
      if (text && t !== doc && t.adoptedStyleSheets && typeof win.CSSStyleSheet === 'function') {
        try {
          if (!sheetCache) { sheetCache = new win.CSSStyleSheet(); sheetCache.replaceSync(text); }
          t.adoptedStyleSheets = t.adoptedStyleSheets.concat([sheetCache]);
          t.__sneUiStyled = true;
          return t;
        } catch (e) { /* fall back to a <style> */ }
      }
      if (text) {
        into.appendChild(h('style', { dataset: { sneUi: '1' }, text: text }));
      } else if (win.chrome && win.chrome.runtime && win.chrome.runtime.getURL) {
        into.appendChild(h('link', { rel: 'stylesheet', href: win.chrome.runtime.getURL('shared/sne-ui.css'), dataset: { sneUi: '1' } }));
      }
      t.__sneUiStyled = true;
      return t;
    }

    /**
     * macBar('Title', {onClose, onMinimize, onZoom, minimized, maximized, terminal, end}) → a macOS-style title bar
     * (.sne-mac__bar): three traffic lights (red Close · yellow Minimise · green Maximise), a centred title and an end
     * slot (.sne-mac__end, optional `end` node). A light with a callback is a real button (aria-label, focusable;
     * yellow / green toggle aria-pressed and read "Restore" while on, and call onMinimize(on, e) / onZoom(on, e));
     * without one it is a greyed, decorative dot (aria-hidden, not focusable). Double-clicking the bar = the green
     * light. bar.setMinimized(on) / bar.setMaximized(on) sync the state when the window changes by other means.
     * Built with createElement, text with textContent only. Put it as the first child of a .sne-mac window.
     */
    function macBar(title, opts) {
      var o = opts || {};
      var bar = doc.createElement('div');
      bar.className = 'sne-mac__bar' + (o.terminal ? ' sne-mac__bar--terminal' : '');
      var lights = doc.createElement('div');
      lights.className = 'sne-mac__lights';
      var state = { min: !!o.minimized, zoom: !!o.maximized }, btn = {};
      var LABEL = { close: 'Close', min: 'Minimise', zoom: 'Maximise' };
      function paint(k) {
        var b = btn[k];
        if (!b) { return; }
        b.setAttribute('aria-pressed', state[k] ? 'true' : 'false');
        var lb = state[k] ? 'Restore' : LABEL[k];
        b.setAttribute('aria-label', lb); b.title = lb;
      }
      [['close', o.onClose], ['min', o.onMinimize], ['zoom', o.onZoom]].forEach(function (d) {
        var k = d[0], live = typeof d[1] === 'function';
        var b = doc.createElement(live ? 'button' : 'span');
        b.className = 'sne-mac__light sne-mac__light--' + k;
        b.setAttribute('data-light', k);
        if (live) {
          b.type = 'button';
          b.title = LABEL[k];
          b.setAttribute('aria-label', LABEL[k]);
          if (k !== 'close') { btn[k] = b; paint(k); }
          b.addEventListener('click', function (e) {
            if (e && e.stopPropagation) { e.stopPropagation(); }
            if (k === 'close') { d[1](e); return; }
            state[k] = !state[k];
            if (state[k]) { state[k === 'min' ? 'zoom' : 'min'] = false; }
            paint('min'); paint('zoom');
            d[1](state[k], e);
          });
          b.addEventListener('dblclick', function (e) { if (e && e.stopPropagation) { e.stopPropagation(); } });
        } else {
          b.setAttribute('aria-hidden', 'true');
        }
        lights.appendChild(b);
      });
      var ttl = doc.createElement('div');
      ttl.className = 'sne-mac__title';
      ttl.textContent = title == null ? '' : String(title);
      var end = doc.createElement('div');
      end.className = 'sne-mac__end';
      if (o.end) { end.appendChild(o.end); }
      bar.appendChild(lights); bar.appendChild(ttl); bar.appendChild(end);
      if (btn.zoom) {
        bar.addEventListener('dblclick', function (e) { if (e && e.target && e.target.parentNode === lights) { return; } btn.zoom.click(); });
      }
      bar.setMinimized = function (on) { state.min = !!on; if (on) { state.zoom = false; } paint('min'); paint('zoom'); };
      bar.setMaximized = function (on) { state.zoom = !!on; if (on) { state.min = false; } paint('min'); paint('zoom'); };
      bar.setTitle = function (text) { ttl.textContent = text == null ? '' : String(text); };
      return bar;
    }
    return {
      macBar: macBar,
      h: h, icon: icon, button: button, setLoading: setLoading, badge: badge,
      tabs: tabs, bindTabKeys: bindTabKeys, segmented: segmented, menu: menu,
      dialog: dialog, confirm: confirmDialog, toast: toast, _toastKit: toastKit,
      switchInput: switchInput, field: field, table: table, empty: empty,
      theme: theme, density: density, normalizeDensity: normalizeDensity, injectStyles: injectStyles, cssText: cssText,
      focusables: focusables, placeMenu: placeMenu, normalizeTheme: normalizeTheme, resolveTheme: resolveTheme, nextTheme: nextTheme,
      ICONS: Object.keys(ICONS), ICON_PATHS: ICONS
    };
  }

  var api = { create: create, normalizeTheme: normalizeTheme, resolveTheme: resolveTheme, nextTheme: nextTheme, placeMenu: placeMenu, THEME_KEY: THEME_KEY,
    normalizeDensity: normalizeDensity, DENSITY_KEY: DENSITY_KEY, DENSITY_STORE: DENSITY_STORE, DENSITIES: DENSITIES, ICON_NAMES: Object.keys(ICONS), ICON_PATHS: ICONS };
  if (typeof window !== 'undefined' && window.document && !window.SNEUI) {
    window.SNEUI = create(window);
    try {
      var de = window.document.documentElement;
      if (de && de.getAttribute && de.getAttribute('data-sne-ui') === 'app') { window.SNEUI.theme.apply(); }
      if (de && de.getAttribute && (de.getAttribute('data-sne-ui') === 'app' || /^(chrome|moz)-extension:$/.test(window.location.protocol))) { window.SNEUI.density.apply(); }
    } catch (e) { /* ignore */ }
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof self !== 'undefined' ? self : this);
