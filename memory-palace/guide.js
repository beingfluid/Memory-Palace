/*
 * 🏛 Memory palace — Guide view (browser): the guide inside the tool. Classic script (window.PalaceGuide), also module.exports for the
 * pure helpers. Own code.
 *
 * The text lives in guide-content.js (SNEPalaceGuide). The same data is written to docs/memory-palace-guide.md, so the page, the
 * document and the tests read ONE source. Everything is drawn with textContent only; nothing is fetched and nothing is stored.
 */
(function (root) {
  'use strict';

  var D = root.PalaceDom, G = root.SNEPalaceGuide;
  var h = D && D.h;

  // ── pure helpers ────────────────────────────────────────────────────────────────────────────────
  /** The element id of a section: "pal-g-stations". */
  function secId(id) { return 'pal-g-' + id; }

  /** The words of one block, for the search. */
  function blockText(b) {
    if (!b) { return ''; }
    if (b.p != null) { return String(b.p); }
    if (b.h != null) { return String(b.h); }
    if (b.ul) { return b.ul.join(' '); }
    if (b.ol) { return b.ol.join(' '); }
    if (b.note != null) { return String(b.note); }
    if (b.table) { return b.table.head.join(' ') + ' ' + b.table.rows.map(function (r) { return r.join(' '); }).join(' '); }
    return '';
  }
  /** Every word of a section (title, lead and blocks), in lower case. */
  function sectionText(s) {
    return [s.title, s.lead].concat((s.blocks || []).map(blockText)).join(' ').toLowerCase();
  }
  /** Does the section hold every word of the query? An empty query matches everything. */
  function matches(s, query) {
    var words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) { return true; }
    var t = sectionText(s);
    return words.every(function (w) { return t.indexOf(w) >= 0; });
  }

  // ── building blocks ─────────────────────────────────────────────────────────────────────────────
  function listEl(tag, items) { return h(tag, {}, items.map(function (t) { return h('li', { text: String(t) }); })); }

  /** A table; in the shortcut section the first column holds keys, drawn as keycaps. */
  function tableEl(t, keys) {
    var head = h('tr', {}, t.head.map(function (c) { return h('th', { scope: 'col', text: String(c) }); }));
    var rows = t.rows.map(function (r) {
      return h('tr', {}, r.map(function (c, i) {
        return i === 0 && keys ? h('td', {}, [h('span', { class: 'pal-kbd', text: String(c) })]) : h('td', { text: String(c == null ? '' : c) });
      }));
    });
    return h('div', { class: 'pal-gtable' }, [h('table', {}, [h('thead', {}, [head]), h('tbody', {}, rows)])]);
  }

  function blockEl(b, sec) {
    if (b.p != null) { return h('p', { text: String(b.p) }); }
    if (b.h != null) { return h('h4', { text: String(b.h) }); }
    if (b.ul) { return listEl('ul', b.ul); }
    if (b.ol) { return listEl('ol', b.ol); }
    if (b.note != null) {
      var warn = b.kind === 'warn';
      return h('div', { class: warn ? 'pal-callout' : 'pal-ok', role: 'note' }, [h('b', { text: warn ? 'Careful: ' : 'Tip: ' }), String(b.note)]);
    }
    if (b.table) { return tableEl(b.table, !!sec && sec.id === 'shortcuts'); }
    return null;
  }

  function sectionEl(s) {
    var kids = [h('h3', { id: secId(s.id) + '-h', text: s.icon + ' ' + s.title }), h('p', { class: 'pal-lead', text: s.lead })];
    (s.blocks || []).forEach(function (b) { var e = blockEl(b, s); if (e) { kids.push(e); } });
    return h('section', { class: 'pal-gsec', id: secId(s.id), 'data-section': s.id, tabindex: '-1', 'aria-labelledby': secId(s.id) + '-h' }, kids);
  }

  // ── the view ────────────────────────────────────────────────────────────────────────────────────
  /** Draw the guide into host. opts.section opens (scrolls to) that section. Returns {destroy, show, filter}. */
  function render(host, app, opts) {
    opts = opts || {};
    if (!G || !D) { host.appendChild(root.document.createTextNode('The guide is not available.')); return { destroy: function () {} }; }

    var q = h('input', { type: 'search', class: 'sne-input pal-gsearch', id: 'pal-guide-q', placeholder: 'Search the guide', 'aria-label': 'Search the guide', autocomplete: 'off' });
    var toc = h('nav', { class: 'pal-toc', 'aria-label': 'Guide sections' });
    var body = h('div', { class: 'pal-gbody' });
    var none = h('div', { class: 'pal-gnone', role: 'status', hidden: true, text: 'No section matches. Try fewer or different words.' });
    var byId = {}, alive = true;

    var parts = G.SECTIONS.map(function (s) {
      var p = { s: s, el: sectionEl(s), link: h('a', { href: '#' + secId(s.id), 'data-g': s.id, text: s.icon + ' ' + s.title }) };
      p.link.addEventListener('click', function (e) { e.preventDefault(); show(s.id); });
      byId[s.id] = p;
      toc.appendChild(p.link);
      body.appendChild(p.el);
      return p;
    });
    body.appendChild(none);

    function mark(id) {
      parts.forEach(function (p) { if (p.s.id === id) { p.link.setAttribute('aria-current', 'true'); } else { p.link.removeAttribute('aria-current'); } });
    }
    /** Hide the sections that do not hold every word typed in the search box. */
    function filter() {
      if (!alive) { return 0; }
      var shown = 0;
      parts.forEach(function (p) {
        var ok = matches(p.s, q.value);
        p.el.hidden = !ok;
        p.link.hidden = !ok;
        if (ok) { shown++; }
      });
      none.hidden = shown > 0;
      return shown;
    }
    /** Scroll to a section (clearing the search first when the section is filtered out). Returns false for an unknown id. */
    function show(id) {
      var p = byId[id];
      if (!alive || !p) { return false; }
      if (p.el.hidden) { q.value = ''; filter(); }
      if (typeof p.el.scrollIntoView === 'function') { try { p.el.scrollIntoView({ block: 'start' }); } catch (e) { p.el.scrollIntoView(); } }
      if (typeof p.el.focus === 'function') { try { p.el.focus({ preventScroll: true }); } catch (e2) { p.el.focus(); } }
      mark(id);
      return true;
    }

    q.addEventListener('input', filter);
    q.addEventListener('keydown', function (e) { if (e.key === 'Escape' && q.value) { e.preventDefault(); e.stopPropagation(); q.value = ''; filter(); } });

    var view = h('div', { class: 'pal-guideview', 'data-view': 'guide' }, [
      h('div', { class: 'pal-ghead' }, [h('h2', { class: 'pal-h', text: '❓ Guide' }), q]),
      h('div', { class: 'pal-guide' }, [toc, body])
    ]);
    host.appendChild(view);
    if (opts.section) { show(opts.section); }
    return { destroy: function () { alive = false; }, show: show, filter: filter };
  }

  var api = { render: render, secId: secId, sectionText: sectionText, blockText: blockText, matches: matches };
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  root.PalaceGuide = api;
}(typeof self !== 'undefined' ? self : this));
