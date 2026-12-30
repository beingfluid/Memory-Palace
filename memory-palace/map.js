/*
 * 🏛 Memory palace — the route map (browser). Classic script (window.PalaceMap), also module.exports for the pure part.
 * spec(palace, {issues}) is pure (no DOM): zones, stations, the path and the route problems. create({...}) draws it as SVG
 * (createElementNS + textContent only) and, when editable, lets the user drag a station (pointer or arrow keys).
 * A station dragged by hand gets a position; the page freezes the automatic layout first so nothing else jumps.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.PalaceMap = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';

  function core() {
    var g = root || {};
    if (g.SNEPalace) { return g.SNEPalace; }
    if (typeof require === 'function') { try { return require('../shared/memory-palace-core.js'); } catch (e) { return null; } }
    return null;
  }

  /** Words kept whole, packed into lines of about `n` characters (nothing is cut off). */
  function wrapLines(text, n) {
    var words = String(text == null ? '' : text).split(/\s+/).filter(Boolean), lines = [], cur = '';
    words.forEach(function (w) {
      if (!cur) { cur = w; }
      else if ((cur + ' ' + w).length <= n) { cur += ' ' + w; }
      else { lines.push(cur); cur = w; }
    });
    if (cur) { lines.push(cur); }
    return lines;
  }

  /** The drawing of a palace as plain data. */
  function spec(p, o) {
    o = o || {};
    var P = core(), lay = P.layout(p), rt = P.route(p), byId = {};
    rt.forEach(function (r) { byId[r.station.id] = r; });
    var issues = o.issues === false ? [] : P.routeIssues(p, lay), bad = {};
    issues.forEach(function (i) { (i.ids || []).forEach(function (id) { bad[id] = true; }); });
    var zones = lay.zones.map(function (z) {
      var hit = P.find(p, z.id), zone = hit && hit.zone;
      return { id: z.id, x: z.x, y: z.y, w: z.w, h: z.h, name: zone ? zone.name : '', color: zone ? zone.color : 'pink' };
    });
    var stations = [];
    lay.path.forEach(function (id) {
      var r = byId[id], at = lay.stations[id];
      if (!r || !at) { return; }
      stations.push({ id: id, number: r.index, x: at.x, y: at.y, name: r.station.name, zoneId: r.zone.id, color: r.zone.color, items: r.station.items.length, filled: r.station.items.length > 0,
        issue: !!bad[id], lines: wrapLines(r.station.name, 15), photo: !!r.station.photo });
    });
    return { width: lay.width, height: lay.height, mode: lay.mode, plan: p.plan ? p.plan.data : '', zones: zones, stations: stations,
      path: stations.map(function (s) { return { x: s.x, y: s.y }; }), unplaced: lay.unplaced.slice(), issues: issues };
  }

  function el(tag, attrs, text) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { if (attrs[k] !== undefined && attrs[k] !== null) { n.setAttribute(k, String(attrs[k])); } });
    if (text !== undefined) { n.textContent = text; }
    return n;
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function pointsOf(path) { return path.map(function (q) { return q.x + ',' + q.y; }).join(' '); }

  /**
   * create({editable, onSelect(id), onMove(id, {x, y}), onAdd({x, y}), label, blind, static}) → {el, set(palace, {selected, here, issues, reveal, flash, trail}), spec(), destroy()}
   * onMove is called once per finished drag or arrow-key nudge with rounded, clamped coordinates.
   * blind: no names, no numbers, no route line; a station shows its number and name only when set() reveals it, and the stations are
   * listed by position, so the order of the tab key does not give the route away. static: the map is only a picture (nothing to click).
   * set(): reveal {stationId: true}, flash {id, kind 'good' | 'bad'}, trail [ids walked so far, drawn as the line in a blind map].
   */
  function create(opts) {
    opts = opts || {};
    var wrap = document.createElement('div');
    wrap.className = 'pal-map-wrap';
    var svg = el('svg', { class: 'pal-map-svg', role: 'group', 'aria-label': opts.label || 'Map of the route. Stations are numbered in the order you walk them.', preserveAspectRatio: 'xMidYMin meet' });
    wrap.appendChild(svg);
    var cur = null, state = { selected: '', here: '', reveal: {}, flash: null, trail: [] }, drag = null;
    if (opts.static) { svg.setAttribute('role', 'img'); }

    function toSvg(ev) {
      var ctm = svg.getScreenCTM ? svg.getScreenCTM() : null;
      if (ctm && ctm.inverse) {
        var inv = ctm.inverse(), pt = svg.createSVGPoint();
        pt.x = ev.clientX; pt.y = ev.clientY;
        var r = pt.matrixTransform(inv);
        return { x: r.x, y: r.y };
      }
      var box = svg.getBoundingClientRect();
      return { x: (ev.clientX - box.left) * (cur ? cur.width / (box.width || 1) : 1), y: (ev.clientY - box.top) * (cur ? cur.height / (box.height || 1) : 1) };
    }
    function focusedId() {
      var a = document.activeElement;
      return a && a.getAttribute && wrap.contains(a) ? a.getAttribute('data-id') : '';
    }
    function draw(refocus) {
      while (svg.firstChild) { svg.removeChild(svg.firstChild); }
      if (!cur) { return; }
      svg.setAttribute('viewBox', '0 0 ' + cur.width + ' ' + cur.height);
      if (cur.plan) { svg.appendChild(el('image', { href: cur.plan, x: 0, y: 0, width: cur.width, height: cur.height, preserveAspectRatio: 'none', opacity: 0.9 })); }
      cur.zones.forEach(function (z) {
        var g = el('g', { class: 'pal-c-' + z.color });
        g.appendChild(el('rect', { class: 'pal-map-zone', x: z.x, y: z.y, width: z.w, height: z.h, rx: 14 }));
        if (!opts.blind) { g.appendChild(el('text', { class: 'pal-map-zname', x: z.x + 12, y: z.y + 22 }, z.name)); }
        svg.appendChild(g);
      });
      if (opts.blind) {
        var tr = state.trail.map(find).filter(Boolean);
        if (tr.length > 1) { svg.appendChild(el('polyline', { class: 'pal-map-path pal-map-trail', points: pointsOf(tr) })); }
      } else if (cur.path.length > 1) { svg.appendChild(el('polyline', { class: 'pal-map-path', points: pointsOf(cur.path) })); }
      var list = opts.blind ? cur.stations.slice().sort(function (a, b) { return a.y - b.y || a.x - b.x; }) : cur.stations;
      list.forEach(function (s) {
        var shown = !opts.blind || state.reveal[s.id] === true;
        var a = { class: 'pal-map-st pal-c-' + s.color, 'data-id': s.id, 'data-filled': s.filled || opts.blind ? 'true' : 'false', 'data-issue': !opts.blind && s.issue ? 'true' : 'false',
          transform: 'translate(' + s.x + ',' + s.y + ')' };
        if (!opts.static) { a.tabindex = 0; a.role = 'button'; a['aria-selected'] = state.selected === s.id ? 'true' : 'false'; }
        if (state.flash && state.flash.id === s.id) { a['data-flash'] = state.flash.kind === 'bad' ? 'bad' : 'good'; }
        a['aria-label'] = shown ? 'Station ' + s.number + ': ' + s.name + ', ' + s.items + (s.items === 1 ? ' item' : ' items') + (opts.editable ? '. Arrow keys move it.' : '')
          : (state.here === s.id ? 'The lit spot' : 'A station');
        var g = el('g', a);
        if (state.here === s.id) { g.appendChild(el('circle', { class: 'pal-map-here', r: 24 })); }
        if (shown) { g.appendChild(el('title', {}, 'Station ' + s.number + ': ' + s.name)); }
        g.appendChild(el('circle', { r: 15 }));
        if (shown) {
          g.appendChild(el('text', { class: 'n' }, String(s.number)));
          s.lines.forEach(function (ln, i) { g.appendChild(el('text', { class: 'l', y: 30 + i * 12 }, ln)); });
        }
        svg.appendChild(g);
      });
      if (refocus) {
        var f = svg.querySelector ? svg.querySelector('[data-id="' + refocus + '"]') : null;
        if (f && f.focus) { f.focus(); }
      }
    }
    function stationOf(node) {
      var n = node;
      while (n && n !== svg) { if (n.getAttribute && n.getAttribute('data-id')) { return n; } n = n.parentNode; }
      return null;
    }
    function find(id) { for (var i = 0; cur && i < cur.stations.length; i++) { if (cur.stations[i].id === id) { return cur.stations[i]; } } return null; }
    function select(id) { state.selected = id; if (opts.onSelect) { opts.onSelect(id); } }

    svg.addEventListener('pointerdown', function (ev) {
      var g = stationOf(ev.target);
      if (!g) { return; }
      var id = g.getAttribute('data-id'), s = find(id);
      if (!s) { return; }
      var at = toSvg(ev);
      drag = { id: id, g: g, sx: ev.clientX, sy: ev.clientY, dx: s.x - at.x, dy: s.y - at.y, moved: false, x: s.x, y: s.y };
      if (opts.editable && svg.setPointerCapture) { try { svg.setPointerCapture(ev.pointerId); } catch (e) { /* the pointer is gone */ } }
    });
    svg.addEventListener('pointermove', function (ev) {
      if (!drag || !opts.editable) { return; }
      if (!drag.moved && Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) < 4) { return; }
      drag.moved = true;
      var at = toSvg(ev);
      drag.x = clamp(Math.round(at.x + drag.dx), 20, cur.width - 20);
      drag.y = clamp(Math.round(at.y + drag.dy), 20, cur.height - 20);
      drag.g.setAttribute('transform', 'translate(' + drag.x + ',' + drag.y + ')');
      var s = find(drag.id);
      if (s) { s.x = drag.x; s.y = drag.y; }
      cur.path = cur.stations.map(function (q) { return { x: q.x, y: q.y }; });
      var line = svg.querySelector ? svg.querySelector('.pal-map-path') : null;
      if (line) { line.setAttribute('points', pointsOf(cur.path)); }
    });
    function finish(ev) {
      if (!drag) { return; }
      var d = drag; drag = null;
      if (svg.releasePointerCapture) { try { svg.releasePointerCapture(ev.pointerId); } catch (e) { /* already released */ } }
      if (d.moved) { if (opts.onMove) { opts.onMove(d.id, { x: d.x, y: d.y }); } }
      else { select(d.id); }
    }
    svg.addEventListener('pointerup', finish);
    svg.addEventListener('pointercancel', function () { drag = null; draw(); });
    svg.addEventListener('keydown', function (ev) {
      var g = stationOf(ev.target);
      if (!g) { return; }
      var id = g.getAttribute('data-id'), s = find(id);
      if (!s) { return; }
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(id); return; }
      var step = ev.shiftKey ? 32 : 8, dx = 0, dy = 0;
      if (ev.key === 'ArrowLeft') { dx = -step; } else if (ev.key === 'ArrowRight') { dx = step; } else if (ev.key === 'ArrowUp') { dy = -step; } else if (ev.key === 'ArrowDown') { dy = step; } else { return; }
      if (!opts.editable) { return; }
      ev.preventDefault();
      var nx = clamp(Math.round(s.x + dx), 20, cur.width - 20), ny = clamp(Math.round(s.y + dy), 20, cur.height - 20);
      if (opts.onMove) { opts.onMove(id, { x: nx, y: ny }); }
    });
    svg.addEventListener('dblclick', function (ev) {
      if (!opts.editable || !opts.onAdd || stationOf(ev.target)) { return; }
      var at = toSvg(ev);
      opts.onAdd({ x: clamp(Math.round(at.x), 20, cur.width - 20), y: clamp(Math.round(at.y), 20, cur.height - 20) });
    });

    return {
      el: wrap,
      spec: function () { return cur; },
      set: function (palace, o) {
        o = o || {};
        var f = focusedId();
        state.selected = o.selected !== undefined ? o.selected : state.selected;
        state.here = o.here || '';
        state.reveal = o.reveal || {};
        state.flash = o.flash || null;
        state.trail = o.trail || [];
        cur = spec(palace, { issues: opts.blind ? false : o.issues });
        draw(f);
        return cur;
      },
      destroy: function () { while (svg.firstChild) { svg.removeChild(svg.firstChild); } }
    };
  }

  return { spec: spec, create: create, wrapLines: wrapLines };
}));
