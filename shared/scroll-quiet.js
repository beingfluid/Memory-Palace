/**
 * SNEScrollQuiet — windows stay scrollable (wheel, trackpad, keys, touch, dragging the content) but show no scrollbars.
 *
 * • Extension pages (chrome-extension:): one document rule for every element.
 * • Content scripts (ISOLATED world, loaded right after shared/ext-alive.js in every group): only the extension's own
 *   UI — every shadow root the extension creates (Element.prototype.attachShadow is wrapped in this world only, so the
 *   page's own shadow roots are untouched; closed roots included) and light-DOM elements with sne- ids / classes. The
 *   page's own scrollbars are never changed.
 * Idempotent (loaded twice = no second wrapper). window.SNEScrollQuiet = {css, apply(root)}.
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.SNEScrollQuiet) { return; }
  var ALL = '* { scrollbar-width: none !important; } *::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }';
  var OURS = '[id^="sne-"], [id^="sne-"] *, [class^="sne-"], [class^="sne-"] *, [class*=" sne-"], [class*=" sne-"] *, [data-sne-chat-float] { scrollbar-width: none !important; }' +
    '[id^="sne-"]::-webkit-scrollbar, [id^="sne-"] *::-webkit-scrollbar, [class^="sne-"]::-webkit-scrollbar, [class^="sne-"] *::-webkit-scrollbar,' +
    '[class*=" sne-"]::-webkit-scrollbar, [class*=" sne-"] *::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }';
  var isExt = typeof location !== 'undefined' && /^(chrome|moz|safari-web)-extension:$/.test(String(location.protocol || ''));
  var sheet = null;
  function constructed() {
    if (sheet !== null) { return sheet; }
    try { sheet = new CSSStyleSheet(); sheet.replaceSync(ALL); } catch (e) { sheet = false; }
    return sheet;
  }
  /** Add the rule to a shadow root (adopted style sheet; a <style> element as the fallback). */
  function apply(root) {
    if (!root || root.__sneScrollQuiet) { return root; }
    try {
      var s = constructed();
      if (s && 'adoptedStyleSheets' in root) { root.adoptedStyleSheets = root.adoptedStyleSheets.concat([s]); }
      else {
        var st = (root.ownerDocument || document).createElement('style');
        st.setAttribute('data-sne-scroll-quiet', '1');
        st.textContent = ALL;
        root.appendChild(st);
      }
      root.__sneScrollQuiet = true;
    } catch (e) { /* a root that refuses styles keeps its scrollbars */ }
    return root;
  }
  function docRule(css) {
    if (typeof document === 'undefined' || !document) { return; }
    function add() {
      try {
        var host = document.head || document.documentElement;
        if (!host || typeof document.createElement !== 'function') { return false; }
        if (typeof document.querySelector === 'function' && document.querySelector('style[data-sne-scroll-quiet-doc]')) { return true; }
        var st = document.createElement('style');
        if (st.setAttribute) { st.setAttribute('data-sne-scroll-quiet-doc', '1'); }
        st.textContent = css;
        host.appendChild(st);
        return true;
      } catch (e) { return true; }   // never break the page over a cosmetic rule
    }
    if (!add() && typeof document.addEventListener === 'function') { document.addEventListener('DOMContentLoaded', add, { once: true }); }
  }
  try { docRule(isExt ? ALL : OURS); } catch (e) { /* cosmetic only */ }
  // every shadow root created from this world (our panels, cards, pills, popups) — the page's own world is separate
  try {
    var orig = Element.prototype.attachShadow;
    if (orig && !orig.__sneScrollQuiet) {
      var wrapped = function attachShadow(init) { return apply(orig.call(this, init)); };
      wrapped.__sneScrollQuiet = true;
      Element.prototype.attachShadow = wrapped;
    }
  } catch (e) { /* frozen prototype */ }
  window.SNEScrollQuiet = { css: ALL, ours: OURS, apply: apply };
})();
