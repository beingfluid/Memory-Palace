/*
 * Presenter icon library (pure): Lucide icons (libs/lucide/icons.js, ISC) → SVG markup / data URLs, search, topic chips.
 * Classic script (window.SNEPresenterIcons) + module.exports. The data holds only plain geometry; attribute values are
 * escaped again here.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPresenterIcons = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  /** topic chips: each a search string that finds a useful set for slides */
  var TOPICS = [
    { id: 'business', label: 'Business', q: 'briefcase chart-line trending handshake target presentation building wallet badge-dollar' },
    { id: 'people', label: 'People', q: 'user users contact smile heart-handshake graduation-cap baby person-standing' },
    { id: 'data', label: 'Data & IT', q: 'database server cloud cpu code terminal network wifi hard-drive monitor' },
    { id: 'security', label: 'Security', q: 'shield lock key fingerprint scan-eye shield-check bug' },
    { id: 'process', label: 'Process', q: 'workflow git-branch repeat refresh route list-checks circle-check arrow-right' },
    { id: 'time', label: 'Time', q: 'clock calendar timer hourglass alarm history' },
    { id: 'talk', label: 'Communication', q: 'message mail phone megaphone bell send at-sign' },
    { id: 'ideas', label: 'Ideas', q: 'lightbulb sparkles rocket star flag award puzzle zap' },
    { id: 'places', label: 'Places', q: 'map globe pin home factory store plane truck' },
    { id: 'status', label: 'Status', q: 'check x alert-triangle info circle-help ban thumbs-up thumbs-down' }
  ];
  var TAGS_OK = { path: 1, circle: 1, ellipse: 1, rect: 1, line: 1, polyline: 1, polygon: 1 };
  function escAttr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
  function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(String(c || '')) ? String(c) : '#e20074'; }
  function safeStroke(w) { var n = +w; return n >= 0.5 && n <= 4 ? n : 2; }
  /** an icon's SVG markup (24 × 24 viewBox, stroke icons), or '' for an unknown name */
  function svg(data, name, o) {
    o = o || {};
    var nodes = data && data.icons && data.icons[name];
    if (!nodes) { return ''; }
    var inner = nodes.map(function (n) {
      if (!TAGS_OK[n[0]]) { return ''; }
      var a = n[1] || {};
      return '<' + n[0] + Object.keys(a).map(function (k) { return ' ' + k + '="' + escAttr(a[k]) + '"'; }).join('') + '/>';
    }).join('');
    var size = o.size ? ' width="' + (+o.size) + '" height="' + (+o.size) + '"' : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"' + size + ' fill="none" stroke="' + safeColor(o.color) + '" stroke-width="' + safeStroke(o.stroke) +
      '" stroke-linecap="round" stroke-linejoin="round">' + inner + '</svg>';
  }
  function dataUrl(markup) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup); }
  /** icon names matching every word of q (name parts first, then tags), best first */
  function search(data, q, limit) {
    var names = Object.keys((data && data.icons) || {});
    var words = String(q || '').toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (!words.length) { return names.slice(0, limit || 240); }
    // a topic string (many words) means "any of these", typed words mean "all of these"
    var any = words.length > 4;
    var scored = [];
    names.forEach(function (n) {
      var tags = ((data.tags && data.tags[n]) || []).join(' ').toLowerCase();
      var score = 0, hits = 0;
      words.forEach(function (w) {
        var s = 0;
        if (n === w) { s = 10; } else if (n.split('-').indexOf(w) >= 0) { s = 7; } else if (n.indexOf(w) === 0) { s = 6; } else if (n.indexOf(w) >= 0) { s = 4; } else if ((' ' + tags + ' ').indexOf(' ' + w + ' ') >= 0) { s = 3; } else if (tags.indexOf(w) >= 0) { s = 1; }
        if (s) { hits++; score += s; }
      });
      if (any ? hits > 0 : hits === words.length) { scored.push([n, score - n.length / 100]); }
    });
    scored.sort(function (a, b) { return b[1] - a[1]; });
    return scored.slice(0, limit || 240).map(function (x) { return x[0]; });
  }
  function label(name) { return String(name || '').replace(/-/g, ' '); }
  return { TOPICS: TOPICS, svg: svg, dataUrl: dataUrl, search: search, label: label, safeColor: safeColor, safeStroke: safeStroke };
}));
