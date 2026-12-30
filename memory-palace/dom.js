/*
 * 🏛 Memory palace — small DOM and file helpers for the page (browser). Classic script (window.PalaceDom), also module.exports for tests.
 * Text goes in with textContent / text nodes only (never HTML strings). Own code.
 */
(function (root) {
  'use strict';

  var doc = root.document;

  /** h('div', {class, text, on: {click}, value, checked, disabled, hidden, aria-*, data-*}, [children]) */
  function h(tag, props, kids) {
    var n = doc.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === undefined || v === null || v === false) { return; }
      if (k === 'text') { n.textContent = String(v); }
      else if (k === 'class') { n.className = v; }
      else if (k === 'style' && typeof v === 'object') { Object.keys(v).forEach(function (s) { if (s.indexOf('--') === 0) { n.style.setProperty(s, v[s]); } else { n.style[s] = v[s]; } }); }
      else if (k === 'on') { Object.keys(v).forEach(function (ev) { n.addEventListener(ev, v[ev]); }); }
      else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden' || k === 'selected' || k === 'type' || k === 'min' || k === 'max' || k === 'step' || k === 'rows') { n[k] = v; }
      else { n.setAttribute(k, v === true ? '' : String(v)); }
    });
    (kids || []).forEach(function (c) { if (c === null || c === undefined || c === false) { return; } n.appendChild(typeof c === 'string' ? doc.createTextNode(c) : c); });
    return n;
  }
  function clear(n) { while (n && n.firstChild) { n.removeChild(n.firstChild); } return n; }
  function $(id) { return doc.getElementById(id); }

  /** A UI-kit button: btn('Save', {variant: 'primary', size: 'sm', title, onClick, id, disabled}) */
  function btn(label, o) {
    o = o || {};
    var cls = 'sne-btn sne-btn--' + (o.variant || 'secondary') + (o.size ? ' sne-btn--' + o.size : '') + (o.className ? ' ' + o.className : '');
    var b = h('button', { type: 'button', class: cls, id: o.id, title: o.title, disabled: !!o.disabled, 'aria-label': o.ariaLabel, 'aria-pressed': o.pressed == null ? null : String(!!o.pressed) }, [label]);
    if (o.onClick) { b.addEventListener('click', o.onClick); }
    return b;
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function pad(n) { return n < 10 ? '0' + n : String(n); }
  /** Local calendar day key YYYY-MM-DD (the same key learn / stats use). */
  function dayKey(ms) { var d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmtDate(ms) {
    if (!ms) { return ''; }
    var d = new Date(ms);
    try { return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (e) { return dayKey(ms); }
  }
  function fmtDateTime(ms) {
    if (!ms) { return ''; }
    var d = new Date(ms);
    try { return d.toLocaleString(); } catch (e) { return d.toISOString(); }
  }
  /** "in 3 days", "2 hours ago", "now" */
  function rel(ms, now) {
    if (!ms) { return ''; }
    var d = ms - now, a = Math.abs(d), future = d > 0;
    var m = Math.round(a / 60000), hr = Math.round(a / 3600000), dd = Math.round(a / 86400000);
    var t;
    if (a < 60000) { return 'now'; }
    if (m < 60) { t = plural(m, 'minute'); } else if (hr < 36) { t = plural(hr, 'hour'); } else { t = plural(dd, 'day'); }
    return future ? 'in ' + t : t + ' ago';
  }
  function mmss(sec) { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ':' + pad(sec % 60); }
  function debounce(fn, ms) {
    var t = null;
    var d = function () { var a = arguments, self = this; if (t) { clearTimeout(t); } t = setTimeout(function () { t = null; fn.apply(self, a); }, ms); };
    d.flush = function () { if (t) { clearTimeout(t); t = null; fn(); } };
    return d;
  }
  function params(search) {
    var out = {};
    String(search || '').replace(/^\?/, '').split('&').forEach(function (p) {
      if (!p) { return; }
      var i = p.indexOf('='), k = i < 0 ? p : p.slice(0, i), v = i < 0 ? '' : p.slice(i + 1);
      try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) { out[k] = v; }
    });
    return out;
  }
  /** Save text or bytes as a file (a Blob and a temporary link; nothing leaves the browser). */
  function download(name, data, mime) {
    var blob = data instanceof root.Blob ? data : new root.Blob([data], { type: mime || 'application/octet-stream' });
    var url = root.URL.createObjectURL(blob);
    var a = h('a', { href: url, download: name, rel: 'noopener' });
    doc.body.appendChild(a);
    a.click();
    setTimeout(function () { if (a.parentNode) { a.parentNode.removeChild(a); } root.URL.revokeObjectURL(url); }, 1000);
  }
  /** File → Promise<string> (UTF-8 text) or <ArrayBuffer>. */
  function readFile(file, as) {
    return new Promise(function (resolve, reject) {
      var fr = new root.FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(fr.error || new Error('The file could not be read.')); };
      if (as === 'buffer') { fr.readAsArrayBuffer(file); } else if (as === 'dataurl') { fr.readAsDataURL(file); } else { fr.readAsText(file); }
    });
  }
  /** An image file → a downscaled JPEG / PNG data URL {data, w, h} (the station photo). max = longest side in px. */
  function imageToData(file, max) {
    max = max || 1280;
    return readFile(file, 'dataurl').then(function (url) {
      return new Promise(function (resolve, reject) {
        var img = new root.Image();
        img.onload = function () {
          var w = img.naturalWidth || img.width, hh = img.naturalHeight || img.height;
          if (!w || !hh) { reject(new Error('The picture has no size.')); return; }
          var k = Math.min(1, max / Math.max(w, hh)), cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(hh * k));
          var c = doc.createElement('canvas');
          c.width = cw; c.height = ch;
          var ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, cw, ch);
          var png = /png|gif|webp|svg/i.test(file.type || '') && cw * ch <= 640 * 640;
          resolve({ data: c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85), w: cw, h: ch });
        };
        img.onerror = function () { reject(new Error('That file is not a picture the browser can open.')); };
        img.src = url;
      });
    });
  }

  /** A UI-kit dialog (focus trap, Esc). Returns {el, body, footer, close, result}; result resolves with the clicked action's value (null = closed). */
  function dialog(o) {
    var U = root.SNEUI;
    if (U && U.dialog) { return U.dialog(o); }
    var body = h('div');
    return { el: body, body: body, footer: h('div'), close: function () { /* no dialog support */ }, result: Promise.resolve(null) };
  }
  /** Ask for one text (single line or several). → Promise<string|null> (null = cancelled). */
  function ask(o) {
    o = o || {};
    var input = o.multiline
      ? h('textarea', { class: 'sne-input', rows: o.rows || 6, value: o.value || '', placeholder: o.placeholder || '', 'aria-label': o.label || o.title || 'Text' })
      : h('input', { type: 'text', class: 'sne-input', value: o.value || '', placeholder: o.placeholder || '', 'aria-label': o.label || o.title || 'Text' });
    var got = null;
    var body = h('div', { class: 'pal-field' }, [o.label ? h('label', { text: o.label }) : null, input, o.hint ? h('span', { class: 'pal-hint', text: o.hint }) : null]);
    var d = dialog({ title: o.title || 'Enter text', body: body, size: o.size, actions: [{ label: o.cancelLabel || 'Cancel', value: null },
      { label: o.okLabel || 'OK', variant: 'primary', value: 'ok', onClick: function () { got = input.value; } }] });
    if (!o.multiline) {
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); var okb = d.footer && d.footer.querySelector ? d.footer.querySelector('.sne-btn--primary') : null; if (okb) { okb.click(); } }
      });
    }
    if (input.focus) { setTimeout(function () { input.focus(); if (input.select && !o.multiline) { input.select(); } }, 0); }
    return d.result.then(function (v) { return v === 'ok' ? got : null; });
  }

  var api = { h: h, clear: clear, $: $, btn: btn, plural: plural, pad: pad, dayKey: dayKey, fmtDate: fmtDate, fmtDateTime: fmtDateTime, rel: rel, mmss: mmss, debounce: debounce,
    params: params, download: download, readFile: readFile, imageToData: imageToData, dialog: dialog, ask: ask };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceDom = api;
}(typeof self !== 'undefined' ? self : this));
