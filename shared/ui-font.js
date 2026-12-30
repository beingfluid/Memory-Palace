/**
 * 🔤 Extension font on the extension's own pages (popup, options, chat, tool pages). chrome.storage.local sne_ui_font
 * {family, id?, category?}; unset = Comic Sans MS (Comic Neue from the bundled pack where it isn't installed), family ''
 * = each page's own font. Marathi / Devanagari text falls back to Nirmala UI / Mangal. Code, editors (Monaco),
 * textareas and contenteditable areas keep their fonts. Applied from a localStorage copy at once (no flash), then from
 * storage, live on changes. Needs shared/sne-fonts.js before it. Not loaded on Presenter / editor / sandbox pages.
 */
(function () {
  'use strict';
  var F = window.SNEFonts, LS = 'sne-ui-font-v1', KEY = F ? F.UI_KEY : 'sne_ui_font';
  var SKIP = ':not(code):not(pre):not(kbd):not(samp):not(textarea):not([contenteditable]):not([contenteditable] *)' +
    ':not([class*="monaco"]):not([class*="monaco"] *):not([class*="mono"]):not([class*="code"]):not(.codicon):not([class*="icon"])' +
    ':not([style*="font-family"]):not([style*="font-family"] *):not([data-own-font]):not([data-own-font] *)';
  function css(stack) {
    return stack ? 'html body, body ' + '*' + SKIP + ' { font-family: ' + stack + ' !important; }' : '';
  }
  function put(stack) {
    var el = document.getElementById('sne-ui-font');
    if (!stack) { if (el) { el.remove(); } return; }
    if (!el) { el = document.createElement('style'); el.id = 'sne-ui-font'; (document.head || document.documentElement).appendChild(el); }
    el.textContent = css(stack);
  }
  function resolve(pref) {
    var p = pref && typeof pref === 'object' ? pref : (F ? F.DEFAULT_UI : { family: 'Comic Sans MS', id: 'comic-neue', category: 'h' });
    if (!p.family) { return { stack: '', id: '' }; }
    var stack = F ? F.stackFor(p.family, p.category) : '"' + p.family + '", sans-serif';
    // the default: Comic Sans MS where installed (Windows), else the bundled Comic Neue
    if (p.family === 'Comic Sans MS') { stack = stack.replace('"Comic Sans MS", ', '"Comic Sans MS", "Comic Neue", '); return { stack: stack, id: 'comic-neue', optional: true }; }
    return { stack: stack, id: p.id || '' };
  }
  function apply(pref) {
    var r = resolve(pref);
    try { localStorage.setItem(LS, r.stack); } catch (e) { /* no storage */ }
    put(r.stack);
    if (r.id && F) {
      if (r.optional && document.fonts && document.fonts.check && document.fonts.check('12px "Comic Sans MS"')) { return; }
      F.use(r.id, document);
    }
  }
  try { var cached = localStorage.getItem(LS); if (cached != null) { put(cached); } } catch (e) { /* no storage */ }
  if (!(window.chrome && chrome.storage && chrome.storage.local)) { return; }
  chrome.storage.local.get(KEY, function (d) { void chrome.runtime.lastError; apply(d && d[KEY]); });
  chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'local' && ch[KEY]) { apply(ch[KEY].newValue); } });
  window.__sneUiFont = { css: css, resolve: resolve, apply: apply };
})();
