/**
 * 🏛 Memory palace ⇄ diagrams (pure: no DOM, no network). Classic script (self.SNEPalaceDiagram), also module.exports.
 * Out: a palace as a Mermaid flowchart, a PlantUML diagram, Graphviz DOT or a mind map (an SNEMind file): zones are boxes, stations
 * follow the route, items hang off their station (with their emoji when they have one).
 * In (a diagram becomes a palace): flowcharts, class, state, ER, sequence, timeline, journey and mind maps (Mermaid); PlantUML
 * (activity, sequence, class / component / state arrows, mind map and WBS); Graphviz DOT; mind map files. The route follows the arrows
 * (every box after the boxes that lead to it, ties by the order the diagram was written, loops broken at the arrow that closes them);
 * diagrams that are written in order (sequence, activity, timeline, trees) keep that order. Nothing is run or fetched; every reader
 * works on text only and never throws.
 *   graph(p, o)   toMermaid / toPlantUml / toDot / toMindMap(p, o)   exportAs(p, formatId, o)   FORMATS
 *   detect(text, name)   parse(text, o) → {graph, format, type, notes, error}   order(graph)   route(graph)   summary(graph)
 *   seed(graph, o)   toPalace(seed, o)   appendSeed(p, seed)
 * graph = {type, order 'edges' | 'appearance', title, groups [{id, label, parent, color}], nodes [{id, label, group, kind, members [text], note}],
 *          edges [{from, to, label, kind}], notes [text]}
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceDiagram = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function globals() { return typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : {}); }
  function load(name, file) {
    var g = globals();
    if (g[name]) { return g[name]; }
    if (typeof require === 'function') { try { return require(file); } catch (e) { return null; } }
    return null;
  }
  function C() { var c = load('SNEPalace', './memory-palace-core.js'); if (!c) { throw new Error('memory-palace-core.js is not loaded'); } return c; }
  function MM() { return load('SNEMermaid', './mermaid-core.js'); }

  function str(v) { return v == null ? '' : String(v); }
  function oneLine(s) { return str(s).replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ').replace(/[ \t]+/g, ' ').trim(); }
  function slug(s) { var t = oneLine(s).toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, '-').replace(/^-+|-+$/g, ''); return t || 'palace'; }
  function has(list, v) { return list.indexOf(v) >= 0; }
  function hexOf(color) { var h = C().COLOR_HEX; return h[color] || h.pink; }
  /** A hex colour mixed with white: k = 0 the colour, 1 white. */
  function mix(hex, k) {
    var m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) { return '#fce7f3'; }
    var out = '#';
    for (var i = 1; i <= 3; i++) {
      var c = parseInt(m[i], 16), v = Math.round(c + (255 - c) * k).toString(16);
      out += v.length < 2 ? '0' + v : v;
    }
    return out;
  }

  var FORMATS = [
    { id: 'mermaid', label: 'Mermaid flowchart', ext: 'mmd', mime: 'text/plain', hint: 'Edit it in the Mermaid editor, paste it into Markdown, GitLab or Confluence.' },
    { id: 'plantuml', label: 'PlantUML', ext: 'puml', mime: 'text/plain', hint: 'Render it with the PlantUML editor or any PlantUML server of your own.' },
    { id: 'dot', label: 'Graphviz DOT', ext: 'dot', mime: 'text/plain', hint: 'Lay it out with Graphviz, in the Diagrams page or on the command line.' },
    { id: 'mindmap', label: 'Mind map', ext: 'sne-mindmap.json', mime: 'application/json', hint: 'Open it as a mind map: zones, stations and items become branches.' }
  ];

  // ── a palace as a graph ─────────────────────────────────────────────────────────────────────────
  function itemLabel(it, withArt) {
    var art = withArt && it.art && it.art.kind === 'emoji' ? it.art.emoji + ' ' : '';
    var text = oneLine(it.text) || oneLine(it.image) || oneLine(it.detail) || (it.art ? 'Picture' : 'Item');
    return art + text;
  }
  /** The palace as boxes and arrows. o: {items (items as leaves, default true), numbers (1. 2. … before station names, default true), art (emoji in front of items, default true), leadIns (lead-in text on the route arrows, default true)}. */
  function graph(p, o) {
    o = o || {};
    var g = { type: 'palace', order: 'edges', title: oneLine(p && p.title) || 'Memory palace', groups: [], nodes: [], edges: [], notes: [] };
    var withItems = o.items !== false, numbers = o.numbers !== false, withArt = o.art !== false, leadIns = o.leadIns !== false;
    var prev = '', n = 0, k = 0;
    ((p && p.zones) || []).forEach(function (z, zi) {
      var gid = 'z' + (zi + 1);
      g.groups.push({ id: gid, label: oneLine(z.name) || 'Zone ' + (zi + 1), parent: '', color: z.color || 'pink' });
      (z.stations || []).forEach(function (s) {
        n++;
        var sid = 's' + n;
        g.nodes.push({ id: sid, label: (numbers ? n + '. ' : '') + (oneLine(s.name) || 'Station ' + n), group: gid, kind: 'station', members: [], note: oneLine(s.description) });
        if (prev) { g.edges.push({ from: prev, to: sid, label: leadIns ? oneLine(s.leadIn) : '', kind: 'route' }); }
        prev = sid;
        if (!withItems) { return; }
        (s.items || []).forEach(function (it) {
          k++;
          var iid = 'i' + k;
          g.nodes.push({ id: iid, label: itemLabel(it, withArt), group: gid, kind: 'item', members: [], note: oneLine(it.detail) });
          g.edges.push({ from: sid, to: iid, label: '', kind: 'item' });
        });
      });
    });
    return g;
  }
  function byGroup(g) {
    var out = {};
    g.groups.forEach(function (gr) { out[gr.id] = []; });
    g.nodes.forEach(function (nd) { if (out[nd.group]) { out[nd.group].push(nd); } });
    return out;
  }

  // ── Mermaid ─────────────────────────────────────────────────────────────────────────────────────
  function mmText(s) { return oneLine(s).replace(/"/g, '#quot;'); }
  function mmEdgeText(s) { return oneLine(s).replace(/\|/g, '#124;').replace(/"/g, '#quot;'); }
  function toMermaid(p, o) {
    o = o || {};
    var g = graph(p, o), L = [], members = byGroup(g), dir = o.direction === 'TB' ? 'TB' : 'LR';
    L.push('%% ' + oneLine(g.title));
    L.push('flowchart ' + dir);
    g.groups.forEach(function (gr) {
      L.push('  subgraph ' + gr.id + '["' + mmText(gr.label) + '"]');
      members[gr.id].forEach(function (nd) {
        L.push(nd.kind === 'item' ? '    ' + nd.id + '(["' + mmText(nd.label) + '"])' : '    ' + nd.id + '["' + mmText(nd.label) + '"]');
      });
      L.push('  end');
    });
    g.edges.forEach(function (e) {
      if (e.kind === 'item') { L.push('  ' + e.from + ' -.- ' + e.to); }
      else { L.push('  ' + e.from + ' -->' + (e.label ? '|"' + mmEdgeText(e.label) + '"| ' : ' ') + e.to); }
    });
    if (o.style !== false) {
      L.push('  classDef station fill:#fce7f3,stroke:#e20074,color:#1f2937');
      L.push('  classDef item fill:#ffffff,stroke:#94a3b8,color:#1f2937');
      var st = g.nodes.filter(function (nd) { return nd.kind === 'station'; }).map(function (nd) { return nd.id; });
      var it = g.nodes.filter(function (nd) { return nd.kind === 'item'; }).map(function (nd) { return nd.id; });
      if (st.length) { L.push('  class ' + st.join(',') + ' station'); }
      if (it.length) { L.push('  class ' + it.join(',') + ' item'); }
      g.groups.forEach(function (gr) { L.push('  style ' + gr.id + ' fill:' + mix(hexOf(gr.color), 0.88) + ',stroke:' + hexOf(gr.color)); });
    }
    return L.join('\n') + '\n';
  }

  // ── PlantUML ────────────────────────────────────────────────────────────────────────────────────
  function puText(s) { return oneLine(s).replace(/\\/g, '\\\\').replace(/"/g, '\''); }
  function toPlantUml(p, o) {
    o = o || {};
    var g = graph(p, o), L = [], members = byGroup(g);
    L.push('@startuml');
    L.push('title ' + puText(g.title));
    L.push(o.direction === 'TB' ? 'top to bottom direction' : 'left to right direction');
    L.push('skinparam shadowing false');
    L.push('skinparam roundCorner 12');
    g.groups.forEach(function (gr) {
      L.push('package "' + puText(gr.label) + '" ' + mix(hexOf(gr.color), 0.88).toUpperCase() + ' {');
      members[gr.id].forEach(function (nd) {
        L.push('  ' + (nd.kind === 'item' ? 'card' : 'rectangle') + ' "' + puText(nd.label) + '" as ' + nd.id + (nd.kind === 'item' ? ' #FFFFFF' : ' #FCE7F3'));
      });
      L.push('}');
    });
    g.edges.forEach(function (e) {
      if (e.kind === 'item') { L.push(e.from + ' .. ' + e.to); }
      else { L.push(e.from + ' --> ' + e.to + (e.label ? ' : ' + puText(e.label) : '')); }
    });
    L.push('@enduml');
    return L.join('\n') + '\n';
  }

  // ── Graphviz DOT ────────────────────────────────────────────────────────────────────────────────
  function dotText(s) { return '"' + str(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n') + '"'; }
  function toDot(p, o) {
    o = o || {};
    var g = graph(p, o), L = [], members = byGroup(g);
    L.push('digraph palace {');
    L.push('  label=' + dotText(g.title) + '; labelloc=t; fontname="Arial"; fontsize=18;');
    L.push('  rankdir=' + (o.direction === 'TB' ? 'TB' : 'LR') + '; compound=true;');
    L.push('  node [shape=box, style="rounded,filled", fillcolor="#fce7f3", color="#e20074", fontname="Arial", fontsize=12];');
    L.push('  edge [color="#9d174d", fontname="Arial", fontsize=10];');
    g.groups.forEach(function (gr) {
      L.push('  subgraph cluster_' + gr.id + ' {');
      L.push('    label=' + dotText(gr.label) + '; style="rounded,filled"; fillcolor="' + mix(hexOf(gr.color), 0.88) + '"; color="' + hexOf(gr.color) + '";');
      members[gr.id].forEach(function (nd) {
        L.push('    ' + nd.id + ' [label=' + dotText(nd.label) + (nd.kind === 'item' ? ', shape=note, fillcolor="#ffffff", color="#94a3b8"' : '') + '];');
      });
      L.push('  }');
    });
    g.edges.forEach(function (e) {
      L.push('  ' + e.from + ' -> ' + e.to + (e.kind === 'item' ? ' [style=dashed, arrowhead=none, color="#94a3b8"]' : e.label ? ' [label=' + dotText(e.label) + ']' : '') + ';');
    });
    L.push('}');
    return L.join('\n') + '\n';
  }

  // ── mind map (SNEMind file) ─────────────────────────────────────────────────────────────────────
  /** The palace as a mind map file (a plain object; the Mind map page normalises and lays it out). */
  function toMindMapObject(p, o) {
    o = o || {};
    var withItems = o.items !== false, withArt = o.art !== false, n = 0, num = 0;
    function id() { n++; return 'n' + n; }
    var root = { id: id(), text: oneLine(p && p.title) || 'Memory palace', children: [] };
    var about = [oneLine(p && p.topic), oneLine(p && p.description)].filter(Boolean).join(' — ');
    if (about) { root.note = about; }
    ((p && p.zones) || []).forEach(function (z, zi) {
      var zn = { id: id(), text: oneLine(z.name) || 'Zone ' + (zi + 1), children: [] };
      if (oneLine(z.notes)) { zn.note = oneLine(z.notes); }
      (z.stations || []).forEach(function (s) {
        num++;
        var sn = { id: id(), text: (o.numbers === false ? '' : num + '. ') + (oneLine(s.name) || 'Station ' + num), children: [] };
        var note = [oneLine(s.leadIn) ? 'Lead-in: ' + oneLine(s.leadIn) : '', oneLine(s.description)].filter(Boolean).join('\n\n');
        if (note) { sn.note = note; }
        if (withItems) {
          (s.items || []).forEach(function (it) {
            var inode = { id: id(), text: oneLine(it.text) || oneLine(it.image) || oneLine(it.detail) || 'Item', children: [] };
            if (oneLine(it.detail) && oneLine(it.text)) { inode.details = oneLine(it.detail); }
            if (oneLine(it.image) && oneLine(it.text)) { inode.note = 'Picture: ' + oneLine(it.image); }
            if (withArt && it.art && it.art.kind === 'emoji') { inode.emoji = it.art.emoji; }
            sn.children.push(inode);
          });
        }
        zn.children.push(sn);
      });
      root.children.push(zn);
    });
    return {
      format: 'sne-mindmap', v: 1, id: 'palace-' + slug(p && p.title), title: root.text, root: root, layout: 'right', theme: 'light',
      branch: { type: 'curve', rainbow: true }, meta: { source: { kind: 'memory-palace', label: root.text } }
    };
  }
  function toMindMap(p, o) { return JSON.stringify(toMindMapObject(p, o), null, 2) + '\n'; }

  /** One export: {id, name, mime, text, label}. Unknown ids give the Mermaid flowchart. */
  function exportAs(p, formatId, o) {
    var f = FORMATS.filter(function (x) { return x.id === formatId; })[0] || FORMATS[0];
    var text = f.id === 'plantuml' ? toPlantUml(p, o) : f.id === 'dot' ? toDot(p, o) : f.id === 'mindmap' ? toMindMap(p, o) : toMermaid(p, o);
    return { id: f.id, name: slug(p && p.title) + '.' + f.ext, mime: f.mime, text: text, label: f.label };
  }

  // ── the graph every reader builds ───────────────────────────────────────────────────────────────
  function newGraph(type, order) {
    var g = { type: type, order: order || 'edges', title: '', groups: [], nodes: [], edges: [], notes: [] };
    var nodeBy = Object.create(null), groupBy = Object.create(null);
    var b = { g: g };
    /** A box (made when it is first mentioned); a later label or group fills what was still empty. */
    b.node = function (id, label, group) {
      id = str(id);
      if (!id) { return null; }
      var base = oneLine(id), n = nodeBy[id];
      if (!n) { n = nodeBy[id] = { id: id, label: base, group: '', kind: 'node', members: [], note: '' }; g.nodes.push(n); }
      var l = oneLine(label);
      if (l && n.label === base) { n.label = l; }
      if (group && !n.group) { n.group = group; }
      return n;
    };
    b.has = function (id) { return !!nodeBy[str(id)]; };
    b.edge = function (from, to, label, kind) {
      from = str(from); to = str(to);
      if (!from || !to) { return; }
      b.node(from); b.node(to);
      g.edges.push({ from: from, to: to, label: oneLine(label), kind: kind || '' });
    };
    b.group = function (id, label, parent) {
      id = str(id);
      if (!id) { return null; }
      var gr = groupBy[id];
      if (!gr) { gr = groupBy[id] = { id: id, label: oneLine(label) || oneLine(id), parent: str(parent), color: '' }; g.groups.push(gr); }
      else if (oneLine(label) && gr.label === oneLine(id)) { gr.label = oneLine(label); }
      return gr;
    };
    b.member = function (id, text) {
      var n = b.node(id), t = oneLine(text);
      if (n && t) { n.members.push(t); }
    };
    b.note = function (t) { if (t && g.notes.indexOf(t) < 0) { g.notes.push(t); } };
    return b;
  }
  var TYPE_LABELS = {
    flowchart: 'flowchart', class: 'class diagram', state: 'state diagram', er: 'entity-relationship diagram', sequence: 'sequence diagram', timeline: 'timeline',
    journey: 'user journey', mindmap: 'mind map', activity: 'activity diagram', graph: 'diagram', component: 'diagram', dot: 'Graphviz graph', palace: 'memory palace'
  };
  function typeLabel(type) { return TYPE_LABELS[type] || 'diagram'; }

  // ── the route through a graph ───────────────────────────────────────────────────────────────────
  /**
   * Box ids in route order. Diagrams written in order (graph.order 'appearance': sequence, activity, timeline, trees) keep that order; the others
   * put every box after the boxes that point at it (ties by the order the diagram was written). An arrow that closes a loop is ignored.
   */
  function order(g) {
    var nodes = (g && g.nodes) || [], ids = nodes.map(function (nd) { return nd.id; });
    if (!g || g.order !== 'edges') { return ids; }
    var n = nodes.length, idx = Object.create(null), out = [], seen = Object.create(null), i;
    ids.forEach(function (id, k) { idx[id] = k; out.push([]); });
    (g.edges || []).forEach(function (e) {
      var a = idx[e.from], c = idx[e.to];
      if (a == null || c == null || a === c) { return; }
      var key = a + ',' + c;
      if (seen[key]) { return; }
      seen[key] = true;
      out[a].push(c);
    });
    var indeg = [], state = [], back = Object.create(null);
    for (i = 0; i < n; i++) { indeg.push(0); state.push(0); }
    out.forEach(function (list) { list.forEach(function (c) { indeg[c]++; }); });
    function walk(start) {
      var stack = [start], pos = [0];
      state[start] = 1;
      while (stack.length) {
        var u = stack[stack.length - 1], k = pos[pos.length - 1];
        if (k < out[u].length) {
          pos[pos.length - 1] = k + 1;
          var v = out[u][k];
          if (state[v] === 1) { back[u + ',' + v] = true; }
          else if (state[v] === 0) { state[v] = 1; stack.push(v); pos.push(0); }
        } else { state[u] = 2; stack.pop(); pos.pop(); }
      }
    }
    for (i = 0; i < n; i++) { if (indeg[i] === 0 && state[i] === 0) { walk(i); } }
    for (i = 0; i < n; i++) { if (state[i] === 0) { walk(i); } }
    var deg = [], adj = [];
    for (i = 0; i < n; i++) { deg.push(0); adj.push([]); }
    out.forEach(function (list, u) { list.forEach(function (v) { if (!back[u + ',' + v]) { adj[u].push(v); deg[v]++; } }); });
    var ready = [], result = [];
    for (i = 0; i < n; i++) { if (deg[i] === 0) { ready.push(i); } }
    while (ready.length) {
      var first = ready.shift();
      result.push(ids[first]);
      adj[first].forEach(function (v) {
        deg[v]--;
        if (deg[v] === 0) {
          var at = 0;
          while (at < ready.length && ready[at] < v) { at++; }
          ready.splice(at, 0, v);
        }
      });
    }
    return result;
  }
  /** The boxes in route order (the node objects). */
  function route(g) {
    var by = Object.create(null);
    ((g && g.nodes) || []).forEach(function (nd) { by[nd.id] = nd; });
    return order(g).map(function (id) { return by[id]; });
  }
  /** What the import dialog shows: counts and the route as a list of names. */
  function summary(g) {
    var nodes = (g && g.nodes) || [], members = 0;
    nodes.forEach(function (nd) { members += nd.members.length; });
    return {
      type: g && g.type || '', typeLabel: typeLabel(g && g.type), title: g && g.title || '', nodes: nodes.length, edges: ((g && g.edges) || []).length,
      groups: ((g && g.groups) || []).length, members: members, ordered: g && g.order === 'edges' ? 'arrows' : 'written', route: route(g).map(function (nd) { return nd.label; })
    };
  }

  // ── a graph as palace places ────────────────────────────────────────────────────────────────────
  function clampInt(v, lo, hi, def) {
    var n = parseInt(v, 10);
    if (!isFinite(n)) { n = def; }
    return Math.min(hi, Math.max(lo, n));
  }
  function chunk(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) { out.push(list.slice(i, i + size)); }
    return out;
  }
  /**
   * A graph as a palace seed {title, method, topic, description, zones [{name, stations [{name, description, leadIn, items [{kind, text, detail}]}]}], notes, stats}.
   * o: {perStation 1 (every box is a place; 2 and more: the boxes become items and that many share a place, so name the places yourself),
   *     itemsPer 3 (members of a box on one place before it continues on the next), zoneSize 8 (places per room when the diagram has no groups, 0 = one room),
   *     useGroups true, zoneName, title, topic, method, description}
   */
  function seed(g, o) {
    o = o || {};
    var core = C(), lim = core.LIMITS, notes = (g && g.notes ? g.notes.slice() : []);
    var ids = order(g), nodeBy = Object.create(null), rank = Object.create(null), gBy = Object.create(null);
    ((g && g.nodes) || []).forEach(function (nd) { nodeBy[nd.id] = nd; });
    ids.forEach(function (id, i) { rank[id] = i; });
    ((g && g.groups) || []).forEach(function (gr) { gBy[gr.id] = gr; });
    var perStation = clampInt(o.perStation, 1, lim.itemsPerStation, 1);
    var itemsPer = clampInt(o.itemsPer, 1, lim.itemsPerStation, 3);
    var zoneSize = o.zoneSize === 0 ? 0 : clampInt(o.zoneSize, 2, lim.stationsPerZone, 8);
    var useGroups = o.useGroups !== false;
    function groupPath(id) {
      var parts = [], seen = Object.create(null), cur = gBy[id];
      while (cur && !seen[cur.id]) { seen[cur.id] = true; parts.unshift(cur.label); cur = cur.parent ? gBy[cur.parent] : null; }
      return parts.join(' › ');
    }
    // the words on the arrow that leads to a box (from a box earlier in the route) become the lead-in of its place
    var lead = Object.create(null);
    ((g && g.edges) || []).forEach(function (e) {
      if (!e.label || rank[e.from] == null || rank[e.to] == null || rank[e.from] >= rank[e.to] || lead[e.to] != null) { return; }
      lead[e.to] = e.label;
    });
    var buckets = [], bucketBy = Object.create(null), loose = '\u0000';
    ids.forEach(function (id) {
      var nd = nodeBy[id];
      var key = useGroups && nd.group && gBy[nd.group] ? groupPath(nd.group) : loose;
      var bk = bucketBy[key];
      if (!bk) { bk = bucketBy[key] = { key: key, nodes: [] }; buckets.push(bk); }
      bk.nodes.push(nd);
    });
    function stationsFor(nodes) {
      var out = [];
      if (perStation === 1) {
        nodes.forEach(function (nd) {
          var members = nd.members.map(oneLine).filter(Boolean);
          var parts = members.length ? chunk(members, itemsPer) : [[]];
          parts.forEach(function (part, pi) {
            out.push({
              name: oneLine(nd.label) + (parts.length > 1 ? ' (' + (pi + 1) + ')' : ''), description: pi === 0 ? oneLine(nd.note) : '', leadIn: pi === 0 ? (lead[nd.id] || '') : '',
              items: part.map(function (t) { return { kind: 'point', text: t }; })
            });
          });
        });
      } else {
        chunk(nodes, perStation).forEach(function (part) {
          out.push({
            name: '', description: '', leadIn: '',
            items: part.map(function (nd) { return { kind: 'point', text: oneLine(nd.label), detail: nd.members.map(oneLine).filter(Boolean).join('; ') || oneLine(nd.note) }; })
          });
        });
      }
      return out;
    }
    var base = oneLine(o.zoneName) || oneLine(g && g.title) || 'Diagram';
    var zones = [];
    // a long chain must not run out of zones before it runs out of stations: the rooms grow instead
    var looseBk = bucketBy[loose], grouped = buckets.length - (looseBk ? 1 : 0);
    if (zoneSize && looseBk) {
      zoneSize = Math.min(lim.stationsPerZone, Math.max(zoneSize, Math.ceil(looseBk.nodes.length / Math.max(1, lim.zones - grouped))));
    }
    buckets.forEach(function (bk) {
      var name = bk.key === loose ? base : bk.key;
      var parts = bk.key === loose && zoneSize && bk.nodes.length > zoneSize ? chunk(bk.nodes, zoneSize) : [bk.nodes];
      parts.forEach(function (nodes, pi) { zones.push({ name: parts.length > 1 ? name + ' (part ' + (pi + 1) + ')' : name, stations: stationsFor(nodes) }); });
    });
    var total = 0, kept = [], left = 0;
    zones.forEach(function (z) {
      if (kept.length >= lim.zones) { left += z.stations.length; return; }
      var room = lim.stations - total;
      if (room <= 0) { left += z.stations.length; return; }
      if (z.stations.length > room) { left += z.stations.length - room; z = { name: z.name, stations: z.stations.slice(0, room) }; }
      total += z.stations.length;
      kept.push(z);
    });
    if (left) { notes.push(left + ' place(s) did not fit: a palace holds at most ' + lim.zones + ' zones and ' + lim.stations + ' stations, so the last ones were left out.'); }
    var items = 0;
    kept.forEach(function (z) { z.stations.forEach(function (s) { items += s.items.length; }); });
    var methods = core.METHODS.map(function (m) { return m.id; });
    var label = typeLabel(g && g.type);
    return {
      title: oneLine(o.title) || oneLine(g && g.title) || 'From a diagram', method: has(methods, o.method) ? o.method : 'imaginary', topic: oneLine(o.topic),
      description: oneLine(o.description) || 'Made from a ' + label + (perStation > 1 ? ': every box is something to remember, so name the places yourself.' : ': every box is a place on the route.'),
      zones: kept, notes: notes, stats: { zones: kept.length, stations: total, items: items }
    };
  }
  /** A seed as a new palace: {palace, notes}. The notes say what the model had to leave out. */
  function toPalace(sd, o) {
    var notes = sd && sd.notes ? sd.notes.slice() : [];
    var data = { title: sd && sd.title, method: sd && sd.method, topic: sd && sd.topic, description: sd && sd.description, zones: (sd && sd.zones) || [] };
    if (o && o.settings) { data.settings = o.settings; }
    return { palace: C().normalize(data, { notes: notes }), notes: notes };
  }
  function countStations(p) {
    var n = 0;
    p.zones.forEach(function (z) { n += z.stations.length; });
    return n;
  }
  /** The zones of a seed added to the end of an existing palace: {palace, added {zones, stations, items}, notes}. */
  function appendSeed(p, sd) {
    var core = C(), lim = core.LIMITS, out = p, notes = sd && sd.notes ? sd.notes.slice() : [];
    var added = { zones: 0, stations: 0, items: 0 }, skipped = 0;
    ((sd && sd.zones) || []).forEach(function (z) {
      if (out.zones.length >= lim.zones) { skipped += z.stations.length; return; }
      out = core.addZone(out, { name: z.name });
      var zid = out.zones[out.zones.length - 1].id;
      added.zones++;
      z.stations.forEach(function (s) {
        var cur = out.zones.filter(function (x) { return x.id === zid; })[0];
        if (!cur || cur.stations.length >= lim.stationsPerZone || countStations(out) >= lim.stations) { skipped++; return; }
        out = core.addStation(out, zid, s);
        added.stations++;
        added.items += Math.min(s.items.length, lim.itemsPerStation);
      });
    });
    if (skipped) { notes.push(skipped + ' place(s) did not fit and were left out (a palace holds at most ' + lim.zones + ' zones and ' + lim.stations + ' stations).'); }
    return { palace: out, added: added, notes: notes };
  }

  // ── trees (mind maps) as graphs ─────────────────────────────────────────────────────────────────
  var MAX_DEPTH = 200;
  /**
   * A tree {text, note, children} as a graph: the first level are the rooms, every node below becomes a place (in the order the tree is written),
   * and the leaves of a place become its items.
   */
  function fromTree(root, type) {
    var b = newGraph(type || 'mindmap', 'appearance'), n = 0, gc = 0, deep = false;
    b.g.title = oneLine(root && root.text);
    function leaf(nd) { return !nd.children || !nd.children.length; }
    function visit(nd, group, depth) {
      if (depth > MAX_DEPTH) { deep = true; return; }
      n++;
      var st = b.node('n' + n, oneLine(nd.text) || 'Topic', group);
      if (nd.note) { st.note = oneLine(nd.note); }
      var kids = nd.children || [];
      kids.forEach(function (c) { if (leaf(c)) { b.member(st.id, c.text); } });
      kids.forEach(function (c) { if (!leaf(c)) { visit(c, group, depth + 1); } });
    }
    ((root && root.children) || []).forEach(function (top) {
      if (leaf(top)) { visit(top, '', 1); return; }
      gc++;
      var gid = 'g' + gc;
      b.group(gid, oneLine(top.text) || 'Zone ' + gc, '');
      top.children.forEach(function (c) { visit(c, gid, 2); });
    });
    if (deep) { b.note('Branches deeper than ' + MAX_DEPTH + ' levels were left out.'); }
    return b.g;
  }

  // ── Mermaid ─────────────────────────────────────────────────────────────────────────────────────
  function fenceBody(text, names) {
    var s = str(text).replace(/\r\n?/g, '\n');
    var m = new RegExp('```\\s*(?:' + names + ')[^\\n]*\\n([\\s\\S]*?)```', 'i').exec(s);
    return m ? m[1] : s;
  }
  function mermaidLines(text) { return fenceBody(text, 'mermaid').split('\n'); }
  var ENTITY = { quot: '"', amp: '&', lt: '<', gt: '>', apos: '\'', nbsp: ' ' };
  /** A Mermaid text with <br> as a space and the #quot; / #124; style entities decoded. */
  function deBr(s) {
    return str(s).replace(/<br\s*\/?>/gi, ' ').replace(/#(quot|amp|lt|gt|apos|nbsp);/g, function (m, n) { return ENTITY[n]; }).replace(/#(\d{2,5});/g, function (m, d) {
      var c = parseInt(d, 10);
      return c > 0 && c < 65536 ? String.fromCharCode(c) : m;
    });
  }
  var MERMAID_KINDS = [
    ['flowchart', /^(?:flowchart|graph)\b/], ['sequence', /^sequenceDiagram\b/], ['class', /^classDiagram(?:-v2)?\b/], ['state', /^stateDiagram(?:-v2)?\b/],
    ['er', /^erDiagram\b/], ['mindmap', /^mindmap\b/], ['timeline', /^timeline\b/], ['journey', /^journey\b/],
    ['other', /^(?:gantt|pie|gitGraph|quadrantChart|sankey(?:-beta)?|xychart(?:-beta)?|block(?:-beta)?|requirementDiagram|architecture(?:-beta)?|kanban|packet(?:-beta)?|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|zenuml|radar(?:-beta)?|treemap(?:-beta)?)\b/]
  ];
  /** What a Mermaid text draws: the id of its first line's kind (front matter and comments skipped), or ''. */
  function mermaidKind(text) {
    var lines = mermaidLines(text), i = 0;
    while (i < lines.length && !lines[i].trim()) { i++; }
    if (i < lines.length && lines[i].trim() === '---') {
      i++;
      while (i < lines.length && lines[i].trim() !== '---') { i++; }
      i++;
    }
    for (; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t || /^%%/.test(t)) { continue; }
      for (var k = 0; k < MERMAID_KINDS.length; k++) { if (MERMAID_KINDS[k][1].test(t)) { return MERMAID_KINDS[k][0]; } }
      return '';
    }
    return '';
  }
  function frontTitle(text) {
    var m = /^\s*---\s*\n([\s\S]*?)\n---/.exec(fenceBody(text, 'mermaid'));
    var t = m ? /^\s*title\s*:\s*(.+?)\s*$/im.exec(m[1]) : null;
    return t ? oneLine(t[1].replace(/^["']|["']$/g, '')) : '';
  }
  function unquote(s) { return str(s).trim().replace(/^"(.*)"$/, '$1'); }
  /** Messages become items of the box that sends them ("Hello → Bob"). */
  function finishSequence(b) {
    var by = Object.create(null);
    b.g.nodes.forEach(function (nd) { by[nd.id] = nd; });
    b.g.edges.forEach(function (e) {
      if (!e.label || !by[e.from] || !by[e.to]) { return; }
      by[e.from].members.push(e.label + (e.from === e.to ? '' : ' → ' + by[e.to].label));
    });
  }

  function mermaidFlow(text) {
    var M = MM();
    if (!M || typeof M.parseFlowchart !== 'function') { return { error: 'The Mermaid reader is not loaded.' }; }
    var f = M.parseFlowchart(text), b = newGraph('flowchart', 'edges');
    f.groups.forEach(function (gr) { b.group(gr.id, deBr(gr.label), gr.parent); });
    f.nodes.forEach(function (nd) { b.node(nd.id, deBr(nd.label), nd.group); });
    f.edges.forEach(function (e) { b.edge(e.from, e.to, deBr(e.label)); });
    return b.g;
  }
  var CLASS_REL = /^(\S+?)\s+(?:"[^"]*"\s+)?(<-->|<\|--|<\|\.\.|\.\.\|>|--\|>|\*--|--\*|o--|--o|-->|<--|\.\.>|<\.\.|\.\.|--|\|>)\s+(?:"[^"]*"\s+)?(\S+?)(?:\s*:\s*(.*))?$/;
  function classId(s) { return str(s).replace(/~.*~$/, '').replace(/^"|"$/g, ''); }
  function mermaidClass(text) {
    var b = newGraph('class', 'edges'), started = false, inClass = '', ns = [];
    mermaidLines(text).forEach(function (raw) {
      var t = raw.trim(), m;
      if (!t || /^%%/.test(t)) { return; }
      if (!started) { if (/^classDiagram/.test(t)) { started = true; } return; }
      if (inClass) {
        if (t === '}') { inClass = ''; } else if (!/^<<.*>>$/.test(t)) { b.member(inClass, t); }
        return;
      }
      if (/^(?:direction|note|click|style|classDef|cssClass|link|callback|accTitle|accDescr|title)\b/.test(t)) { return; }
      if ((m = /^namespace\s+(\S+?)\s*\{?\s*$/.exec(t))) { b.group(m[1], m[1], ns.length ? ns[ns.length - 1] : ''); ns.push(m[1]); return; }
      if (t === '}') { ns.pop(); return; }
      if ((m = /^class\s+([^\s{[~]+)(?:~[^~]*~)?(?:\s*\["([^"]*)"\])?\s*(\{)?\s*(\})?\s*$/.exec(t))) {
        b.node(m[1], m[2] || m[1], ns.length ? ns[ns.length - 1] : '');
        if (m[3] && !m[4]) { inClass = m[1]; }
        return;
      }
      if ((m = CLASS_REL.exec(t))) { b.edge(classId(m[1]), classId(m[3]), m[4]); return; }
      if ((m = /^([^\s:]+)\s*:\s*(.+)$/.exec(t))) { b.member(classId(m[1]), m[2]); }
    });
    return b.g;
  }
  function mermaidState(text) {
    var b = newGraph('state', 'edges'), started = false, stack = [], inNote = false;
    var EDGE = /^(\[\*\]|[^\s:{}]+)\s*-->\s*(\[\*\]|[^\s:{}]+)(?:\s*:\s*(.*))?$/;
    mermaidLines(text).forEach(function (raw) {
      var t = raw.trim(), m;
      if (!t || /^%%/.test(t)) { return; }
      if (!started) { if (/^stateDiagram/.test(t)) { started = true; } return; }
      if (inNote) { if (/^end\s+note\b/i.test(t)) { inNote = false; } return; }
      if (/^note\b/i.test(t)) { if (t.indexOf(':') < 0) { inNote = true; } return; }
      if (/^(?:direction|classDef|class|style|click|accTitle|accDescr|hide)\b/.test(t) || t === '--') { return; }
      var grp = stack.length ? stack[stack.length - 1] : '';
      if (t === '}') { stack.pop(); return; }
      if ((m = /^state\s+"([^"]*)"\s+as\s+(\S+?)\s*(\{)?$/.exec(t))) {
        b.node(m[2], m[1], grp);
        if (m[3]) { b.group(m[2], m[1], grp); stack.push(m[2]); }
        return;
      }
      if ((m = /^state\s+(\S+?)\s*(?:<<\w+>>)?\s*(\{)?$/.exec(t))) {
        b.node(m[1], '', grp);
        if (m[2]) { b.group(m[1], m[1], grp); stack.push(m[1]); }
        return;
      }
      if ((m = EDGE.exec(t))) {
        var a = m[1], c = m[2];
        if (a === '[*]' && c === '[*]') { return; }
        if (a === '[*]') { b.node(c, '', grp); return; }
        if (c === '[*]') { b.node(a, '', grp); return; }
        b.node(a, '', grp);
        b.node(c, '', grp);
        b.edge(a, c, m[3]);
        return;
      }
      if ((m = /^([^\s:]+)\s*:\s*(.+)$/.exec(t))) { b.member(m[1], m[2]); }
    });
    return b.g;
  }
  function mermaidEr(text) {
    var b = newGraph('er', 'edges'), started = false, inEntity = '';
    var REL = /^("[^"]+"|[^\s{|}]+)\s+([|}o{][|}o{]?(?:--|\.\.)[|}o{][|}o{]?)\s+("[^"]+"|\S+)\s*(?::\s*(.*))?$/;
    mermaidLines(text).forEach(function (raw) {
      var t = raw.trim(), m;
      if (!t || /^%%/.test(t)) { return; }
      if (!started) { if (/^erDiagram/.test(t)) { started = true; } return; }
      if (inEntity) { if (t === '}') { inEntity = ''; } else { b.member(inEntity, t); } return; }
      if (/^(?:direction|title|accTitle|accDescr|style|classDef|class)\b/.test(t)) { return; }
      if ((m = /^("[^"]+"|[^\s{[]+)(?:\s*\[([^\]]*)\])?\s*\{\s*(\})?$/.exec(t))) {
        var id = unquote(m[1]);
        b.node(id, m[2] ? unquote(m[2]) : id);
        if (!m[3]) { inEntity = id; }
        return;
      }
      if ((m = REL.exec(t))) { b.edge(unquote(m[1]), unquote(m[3]), unquote(m[4] || '')); }
    });
    return b.g;
  }
  function mermaidSequence(text) {
    var b = newGraph('sequence', 'appearance'), started = false;
    var MSG = /^([^\s\-<>]+?)\s*(<<--?>>|--?>>?|--?x|--?\))\s*[+-]?\s*([^\s:]+?)\s*:\s*(.*)$/;
    mermaidLines(text).forEach(function (raw) {
      var t = raw.trim(), m;
      if (!t || /^%%/.test(t)) { return; }
      if (!started) { if (/^sequenceDiagram\b/.test(t)) { started = true; } return; }
      if ((m = /^(?:participant|actor)\s+(\S+?)(?:\s+as\s+(.+))?$/.exec(t))) { b.node(m[1], deBr(m[2] || m[1])); return; }
      if ((m = /^title\s*:?\s*(.+)$/i.exec(t))) { b.g.title = oneLine(deBr(m[1])); return; }
      if (/^(?:autonumber|activate|deactivate|note|loop|alt|else|opt|par|and|critical|option|break|rect|end|box|links?|properties|details|create|destroy)\b/i.test(t)) { return; }
      if ((m = MSG.exec(t))) { b.edge(m[1], m[3], deBr(m[4])); }
    });
    finishSequence(b);
    return b.g;
  }
  function mermaidMind(text) {
    var M = MM();
    if (!M || typeof M.parseMindmap !== 'function') { return { error: 'The Mermaid reader is not loaded.' }; }
    function conv(n, depth) { return { text: n.text, note: '', children: depth > MAX_DEPTH ? [] : (n.children || []).map(function (c) { return conv(c, depth + 1); }) }; }
    return fromTree(conv(M.parseMindmap(text).root, 0), 'mindmap');
  }
  function mermaidTimeline(text) {
    var b = newGraph('timeline', 'appearance'), started = false, gc = 0, n = 0, grp = '', last = null;
    mermaidLines(text).forEach(function (raw) {
      var t = raw.trim(), m;
      if (!t || /^%%/.test(t)) { return; }
      if (!started) { if (/^timeline\b/.test(t)) { started = true; } return; }
      if ((m = /^title\s+(.+)$/i.exec(t))) { b.g.title = oneLine(deBr(m[1])); return; }
      if ((m = /^section\s+(.+)$/i.exec(t))) { gc++; grp = 'g' + gc; b.group(grp, deBr(m[1]), ''); return; }
      if (t.charAt(0) === ':') {
        if (last) { t.slice(1).split(/\s*:\s+/).forEach(function (e) { b.member(last.id, deBr(e)); }); }
        return;
      }
      var parts = t.split(/\s*:\s+/);
      n++;
      last = b.node('t' + n, deBr(parts[0]), grp);
      parts.slice(1).forEach(function (e) { b.member(last.id, deBr(e)); });
    });
    return b.g;
  }
  function mermaidJourney(text) {
    var b = newGraph('journey', 'appearance'), started = false, gc = 0, n = 0, grp = '';
    mermaidLines(text).forEach(function (raw) {
      var t = raw.trim(), m;
      if (!t || /^%%/.test(t)) { return; }
      if (!started) { if (/^journey\b/.test(t)) { started = true; } return; }
      if ((m = /^title\s+(.+)$/i.exec(t))) { b.g.title = oneLine(deBr(m[1])); return; }
      if ((m = /^section\s+(.+)$/i.exec(t))) { gc++; grp = 'g' + gc; b.group(grp, deBr(m[1]), ''); return; }
      if ((m = /^(.+?)\s*:\s*(\d+)\s*(?::\s*(.*))?$/.exec(t))) {
        n++;
        var nd = b.node('j' + n, deBr(m[1]), grp);
        nd.note = 'Score ' + m[2];
        if (m[3] && oneLine(m[3])) { b.member(nd.id, m[3]); }
      }
    });
    return b.g;
  }
  function parseMermaid(text) {
    var kind = mermaidKind(text), g;
    if (kind === 'flowchart') { g = mermaidFlow(text); }
    else if (kind === 'class') { g = mermaidClass(text); }
    else if (kind === 'state') { g = mermaidState(text); }
    else if (kind === 'er') { g = mermaidEr(text); }
    else if (kind === 'sequence') { g = mermaidSequence(text); }
    else if (kind === 'mindmap') { g = mermaidMind(text); }
    else if (kind === 'timeline') { g = mermaidTimeline(text); }
    else if (kind === 'journey') { g = mermaidJourney(text); }
    else if (kind === 'other') { return { error: 'This kind of Mermaid diagram (charts, Gantt, Git graphs …) has no boxes to turn into places. Flowcharts, class, state, ER, sequence, timeline, journey and mind map diagrams work.' }; }
    else { return { error: 'The first line of a Mermaid diagram says what it is, for example "flowchart TD".' }; }
    if (g && !g.error && !g.title) { g.title = frontTitle(text); }
    return g;
  }

  // ── PlantUML ────────────────────────────────────────────────────────────────────────────────────
  /** The lines of a PlantUML text between @start… and @end… (a fenced block works too) without comments, notes, settings and legends: {kind, title, lines}. */
  function plantBody(text) {
    var s = fenceBody(text, 'plantuml|puml|uml');
    var st = /^[ \t]*@start(\w+)[^\n]*$/im.exec(s), kind = st ? st[1].toLowerCase() : 'uml';
    if (st) { s = s.slice(st.index + st[0].length); }
    var en = /^[ \t]*@end\w+/im.exec(s);
    if (en) { s = s.slice(0, en.index); }
    s = s.replace(/\/'[\s\S]*?'\//g, '');
    var out = [], title = '', until = null;
    s.split('\n').forEach(function (raw) {
      var t = raw.trim(), m;
      if (until) { if (until.test(t)) { until = null; } return; }
      if (!t || t.charAt(0) === '\'') { return; }
      var arrowish = /^\S+\s+[<|*o#x+^{}]{0,2}[-.=~]+[<|*o#x+^{}>]{0,2}(?:\s|$)/.test(t);
      if ((m = /^title\s+(.+)$/i.exec(t))) { title = puDecode(m[1]); return; }
      if (/^legend\b/i.test(t)) { until = /^end\s*legend$/i; return; }
      if (/^(?:header|footer)\s*$/i.test(t)) { until = /^end\s*(?:header|footer)$/i; return; }
      if (!arrowish && /^[rh]?note\b/i.test(t)) { if (t.indexOf(':') < 0) { until = /^end\s*[rh]?note$/i; } return; }
      if (/^skinparam\b.*\{\s*$/i.test(t)) { until = /^\}$/; return; }
      if ((!arrowish && /^(?:skinparam|hide|show|scale|set|caption|mainframe|header|footer|autonumber)\b/i.test(t)) || t.charAt(0) === '!' || /^(?:left to right|top to bottom)\s+direction\b/i.test(t)) { return; }
      out.push(t);
    });
    return { kind: kind, title: title, lines: out };
  }
  /** Arrow styles inside the dashes (-down->, -[#red]->) do not matter for the route. */
  function plantArrowStyle(line) {
    return str(line).replace(/([-.])(?:up|down|left|right)(?=[-.])/gi, '$1').replace(/([-.])\[[^\]]*\](?=[-.>]|\s)/g, '$1');
  }
  /** PlantUML text: \n is a line break (a space here), \\ one backslash. */
  function puDecode(s) { return oneLine(str(s).replace(/\\\\/g, '\u0001').replace(/\\n/g, ' ').replace(/\u0001/g, '\\')); }
  function bare(s) {
    var t = str(s).trim();
    var m = /^"(.*)"$/.exec(t) || /^\[(.*)\]$/.exec(t) || /^\((.*)\)$/.exec(t) || /^:(.*):$/.exec(t);
    return puDecode(m ? m[1] : t);
  }
  function refId(tok) { return bare(str(tok).replace(/\s*<<[^>]*>>/g, '').replace(/\s+#\w+$/, '')); }
  /** "Long name" as id | id as "Long name" | "Name" | Name: the id other lines use and the name shown. */
  function plantName(rest) {
    var t = oneLine(rest).replace(/\s*\{\s*$/, '').replace(/\s+order\s+\d+\s*$/i, '').replace(/\s*<<[^>]*>>/g, '').replace(/\s+#\w+(?:[-\/]#?\w+)?\s*$/, '').trim();
    var m = /^(.+?)\s+as\s+(.+)$/i.exec(t);
    if (m) {
      var l = m[1].trim(), r = m[2].trim(), lq = /^["\[(:]/.test(l);
      return { id: lq ? bare(r) : bare(l), label: lq ? bare(l) : bare(r) };
    }
    var one = bare(t);
    return { id: one, label: one };
  }
  function isPseudo(tok) { return /^(?:\[\*\]|\(\*\)|\*|\[H\*?\])$/.test(str(tok).trim()); }
  /** The index of the colon that starts the label of an arrow ("B : label"), skipping :actor: tokens, quotes and brackets; -1 when there is none. */
  function labelColon(s) {
    var i = 0, q = false, d = 0;
    if (s.charAt(0) === ':') {
      var j = s.indexOf(':', 1);
      if (j < 0) { return -1; }
      i = j + 1;
    }
    for (; i < s.length; i++) {
      var c = s.charAt(i);
      if (c === '"') { q = !q; }
      else if (!q && (c === '[' || c === '(')) { d++; }
      else if (!q && (c === ']' || c === ')')) { d = Math.max(0, d - 1); }
      else if (c === ':' && !q && d === 0) { return i; }
    }
    return -1;
  }
  var PLANT_ARROW = /^(.+?)\s+([<|*o#x+^{}]{0,2}[-.=~]+[<|*o#x+^{}>]{0,2})\s+(.+)$/;
  var PLANT_COMPACT = /^([^\s<>|*#+^{}.=~\-:"]+)\s*((?:<\|?|[*o#x+^])?(?:--+|\.\.+|==+)(?:\|>|>|[*o#x+^])?)\s*(.+)$/;
  /** One arrow line as {from, to, label, reverse} (reverse: the arrow points at the first box), or null. */
  function plantEdge(line) {
    var t = plantArrowStyle(line);
    var m = PLANT_ARROW.exec(t) || PLANT_COMPACT.exec(t);
    if (!m) { return null; }
    var left = m[1].trim(), arrow = m[2], right = m[3].trim();
    if (left.replace(/^:[^:]+:/, '').replace(/:[^:]+:$/, '').indexOf(':') >= 0) { return null; }
    var label = '', cut = labelColon(right);
    if (cut >= 0) { label = right.slice(cut + 1); right = right.slice(0, cut); }
    left = left.replace(/\s+"[^"]*"\s*$/, '').trim();
    right = right.trim().replace(/^"[^"]*"\s+(?=\S)/, '').trim();
    if (!left || !right) { return null; }
    return { from: left, to: right, label: puDecode(label), reverse: arrow.charAt(0) === '<' && arrow.charAt(arrow.length - 1) !== '>' };
  }
  var MEMBER_KINDS = /^(?:abstract class|class|abstract|interface|enum|entity|object|annotation|struct|protocol|exception|metaclass|stereotype|record|dataclass)$/;
  var DECL = /^(abstract\s+class|class|abstract|interface|enum|entity|object|annotation|struct|protocol|exception|metaclass|stereotype|record|dataclass|package|namespace|node|cloud|database|folder|frame|storage|rectangle|component|together|card|file|artifact|queue|stack|agent|boundary|control|collections|hexagon|person|process|usecase|actor|label|circle|diamond|state)\s+(.+)$/i;

  function plantGraph(lines) {
    var classy = lines.some(function (l) { return /^(?:abstract\s+class|class|interface|enum)\s/i.test(l) || /(?:<\||\|>|\*--|--\*|\bo--|--o\b)/.test(l); });
    var stately = lines.some(function (l) { return /\[\*\]/.test(l) || /^state\s/i.test(l); });
    var b = newGraph(classy ? 'class' : stately ? 'state' : 'component', 'edges'), stack = [];
    function groupNow() {
      for (var i = stack.length - 1; i >= 0; i--) { if (stack[i].type === 'group') { return stack[i].id; } }
      return '';
    }
    lines.forEach(function (l) {
      var top = stack.length ? stack[stack.length - 1] : null, m;
      if (top && top.type === 'members') {
        if (l === '}') { stack.pop(); } else if (!/^[-=._]{2,}/.test(l)) { b.member(top.id, l); }
        return;
      }
      if (l === '}') { stack.pop(); return; }
      var grp = groupNow();
      if ((m = /^state\s+("[^"]*"|[^\s:{]+)\s*:\s*(.+)$/i.exec(l))) { b.member(refId(m[1]), m[2]); return; }
      if ((m = DECL.exec(l))) {
        var kind = m[1].toLowerCase().replace(/\s+/g, ' '), rest = m[2].replace(/\s+(?:extends|implements)\s+.+?(?=\s*\{?\s*$)/i, ''), opens = /\{\s*$/.test(rest), nm = plantName(rest);
        if (kind === 'together' && opens) { stack.push({ type: 'skip', id: '' }); return; }
        if (!nm.id) { if (opens) { stack.push({ type: 'skip', id: '' }); } return; }
        if (MEMBER_KINDS.test(kind)) {
          b.node(nm.id, nm.label, grp);
          if (opens) { stack.push({ type: 'members', id: nm.id }); }
          return;
        }
        if (opens) { b.group(nm.id, nm.label, grp); stack.push({ type: 'group', id: nm.id }); return; }
        b.node(nm.id, nm.label, grp);
        return;
      }
      var e = plantEdge(l);
      if (e) {
        var from = e.from, to = e.to;
        if (e.reverse && !classy) { from = e.to; to = e.from; }
        var ida = isPseudo(from) ? '' : refId(from), idb = isPseudo(to) ? '' : refId(to);
        if (ida) { b.node(ida, '', grp); }
        if (idb) { b.node(idb, '', grp); }
        if (ida && idb) { b.edge(ida, idb, e.label); }
        return;
      }
      if ((m = /^([^\s:]+)\s*:\s*(.+)$/.exec(l))) { b.member(refId(m[1]), m[2]); return; }
      if ((m = /^(\[[^\]]+\]|\([^)]+\)|:[^:]+:)(?:\s+as\s+(\S+))?\s*$/.exec(l))) { b.node(m[2] ? m[2] : refId(m[1]), bare(m[1]), grp); }
    });
    return b.g;
  }
  function plantSequence(lines) {
    var b = newGraph('sequence', 'appearance');
    var MSG = /^("[^"]+"|[^\s<>\-\\\/:]+)\s*((?:<<?|[\\\/]{1,2}|[ox])?-{1,2}(?:>>?|[\\\/]{1,2}|[ox])?)\s*("[^"]+"|[^\s:+*!]+)\s*(?:[+*!]{2}\s*)?(?::\s*(.*))?$/;
    lines.forEach(function (raw) {
      var l = plantArrowStyle(raw), m;
      if ((m = /^(?:participant|actor|boundary|control|entity|database|collections|queue)\s+(.+)$/i.exec(l))) {
        var nm = plantName(m[1]);
        if (nm.id) { b.node(nm.id, nm.label); }
        return;
      }
      if (/^(?:activate|deactivate|destroy|return|alt|else|end|loop|opt|par|group|critical|break|ref|box|create|newpage|\.\.\.|\|\|\||==)/i.test(l)) { return; }
      if ((m = MSG.exec(l))) {
        var from = refId(m[1]), to = refId(m[3]);
        if (m[2].charAt(0) === '<' && m[2].charAt(m[2].length - 1) !== '>') { var t = from; from = to; to = t; }
        if (from && to) { b.edge(from, to, puDecode(m[4])); }
      }
    });
    finishSequence(b);
    return b.g;
  }
  function plantActivity(lines) {
    var b = newGraph('activity', 'appearance'), n = 0, lane = '', stack = [], buf = null, prev = '';
    function groupNow() { return stack.length ? stack[stack.length - 1] : lane; }
    function add(label) {
      var text = puDecode(label);
      if (!text) { return; }
      n++;
      var id = 'a' + n;
      b.node(id, text, groupNow());
      if (prev) { b.edge(prev, id, ''); }
      prev = id;
    }
    lines.forEach(function (l) {
      var m;
      if (buf !== null) {
        buf += ' ' + l;
        if (/;\s*$/.test(l)) { add(buf.replace(/;\s*$/, '')); buf = null; }
        return;
      }
      if ((m = /^\|(?:#\w+\|)?([^|]+)\|$/.exec(l))) { lane = 'l:' + oneLine(m[1]); b.group(lane, m[1], ''); return; }
      if ((m = /^(?:partition|group|rectangle|card|package|swimlane)\s+("[^"]+"|\S+)(?:\s+#\w+)?\s*\{$/i.exec(l))) { var gid = 'p' + (stack.length + n + b.g.groups.length); b.group(gid, bare(m[1]), stack.length ? stack[stack.length - 1] : ''); stack.push(gid); return; }
      if (l === '}') { stack.pop(); return; }
      if (l.charAt(0) === ':') {
        if (/;\s*$/.test(l)) { add(l.slice(1).replace(/;\s*$/, '')); } else { buf = l.slice(1); }
        return;
      }
      if ((m = /^(?:else)?if\s*\((.+?)\)\s*(?:then.*)?$/i.exec(l)) || (m = /^while\s*\((.+?)\)/i.exec(l)) || (m = /^repeat\s+while\s*\((.+?)\)/i.exec(l)) || (m = /^switch\s*\((.+?)\)/i.exec(l)) || (m = /^case\s*\((.+?)\)/i.exec(l))) { add(m[1]); }
    });
    return b.g;
  }
  function plantMind(lines, title) {
    var container = { text: title || 'Mind map', children: [] }, stack = [{ depth: 0, node: container }];
    lines.forEach(function (l) {
      var m = /^(\*+|\++|-+)(?:\[[^\]]*\])?_?\s*(.*)$/.exec(l);
      if (!m) { return; }
      var depth = m[1].length, node = { text: oneLine(m[2].replace(/^:/, '').replace(/;$/, '')), note: '', children: [] };
      while (stack.length > 1 && stack[stack.length - 1].depth >= depth) { stack.pop(); }
      stack[stack.length - 1].node.children.push(node);
      stack.push({ depth: depth, node: node });
    });
    var root = container.children.length === 1 ? container.children[0] : container;
    return fromTree(root, 'mindmap');
  }
  function plantFlavor(lines) {
    var j = lines.join('\n');
    if (/^(?:start|stop)\s*$/im.test(j) || /^:[^;\n]*;\s*$/m.test(j)) { return 'activity'; }
    if (/^(?:participant|boundary|control|autonumber|activate|deactivate|alt|loop|opt|par|critical|break|ref)\b/im.test(j)) { return 'sequence'; }
    return 'graph';
  }
  function parsePlantUml(text) {
    var body = plantBody(text), g;
    if (body.kind === 'mindmap' || body.kind === 'wbs') { g = plantMind(body.lines, body.title); }
    else if (body.kind !== 'uml') { return { error: 'This kind of PlantUML diagram (@start' + body.kind + ') has no boxes to turn into places. Activity, sequence, class, component, state, use case, mind map and WBS diagrams work.' }; }
    else {
      var f = plantFlavor(body.lines);
      g = f === 'activity' ? plantActivity(body.lines) : f === 'sequence' ? plantSequence(body.lines) : plantGraph(body.lines);
    }
    if (g && !g.title) { g.title = body.title; }
    return g;
  }

  // ── Graphviz DOT ────────────────────────────────────────────────────────────────────────────────
  function dotHtml(s) {
    return oneLine(str(s).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' '));
  }
  var DOT_WORD = /[A-Za-z0-9_.\u0080-\uFFFF]/;
  function dotTokens(src) {
    var s = str(src).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), i = 0, n = s.length, out = [];
    while (i < n) {
      var c = s.charAt(i);
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && s.charAt(i + 1) === '/') { while (i < n && s.charAt(i) !== '\n') { i++; } continue; }
      if (c === '/' && s.charAt(i + 1) === '*') { var e = s.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === '#' && (i === 0 || s.charAt(i - 1) === '\n')) { while (i < n && s.charAt(i) !== '\n') { i++; } continue; }
      if (c === '"') {
        var v = '';
        i++;
        while (i < n && s.charAt(i) !== '"') {
          var ch = s.charAt(i);
          if (ch === '\\' && i + 1 < n) {
            var nx = s.charAt(i + 1);
            if (nx === '"') { v += '"'; } else if (nx === '\\') { v += '\\'; } else if (nx === 'n' || nx === 'l' || nx === 'r') { v += ' '; } else if (nx !== '\n') { v += ch + nx; }
            i += 2;
            continue;
          }
          v += ch;
          i++;
        }
        i++;
        out.push({ t: 'id', v: v, q: true });
        continue;
      }
      if (c === '<') {
        var depth = 0, j = i;
        for (; j < n; j++) {
          var d = s.charAt(j);
          if (d === '<') { depth++; } else if (d === '>') { depth--; if (depth === 0) { break; } }
        }
        out.push({ t: 'id', v: dotHtml(s.slice(i + 1, j)), q: true });
        i = j + 1;
        continue;
      }
      if (c === '-' && (s.charAt(i + 1) === '>' || s.charAt(i + 1) === '-')) { out.push({ t: 'edge' }); i += 2; continue; }
      if ('{}[];,=:'.indexOf(c) >= 0) { out.push({ t: c }); i++; continue; }
      if (DOT_WORD.test(c) || (c === '-' && /[0-9.]/.test(s.charAt(i + 1)))) {
        var k = i + 1;
        while (k < n && DOT_WORD.test(s.charAt(k))) { k++; }
        out.push({ t: 'id', v: s.slice(i, k), q: false });
        i = k;
        continue;
      }
      i++;
    }
    return out;
  }
  function parseDot(text) {
    var tk = dotTokens(fenceBody(text, 'dot|graphviz|gv')), pos = 0, b = newGraph('dot', 'edges');
    function peek(o) { return tk[pos + (o || 0)]; }
    function isKw(t, w) { return !!t && t.t === 'id' && !t.q && t.v.toLowerCase() === w; }
    if (isKw(peek(), 'strict')) { pos++; }
    if (!isKw(peek(), 'digraph') && !isKw(peek(), 'graph')) { return { error: 'A Graphviz file starts with "digraph" or "graph".' }; }
    pos++;
    if (peek() && peek().t === 'id') { pos++; }
    if (!peek() || peek().t !== '{') { return { error: 'A Graphviz file needs a { after "digraph".' }; }
    pos++;
    function attrs() {
      var out = {};
      while (peek() && peek().t === '[') {
        pos++;
        while (peek() && peek().t !== ']') {
          var k = peek();
          if (k.t === 'id' && peek(1) && peek(1).t === '=') {
            var val = peek(2);
            out[k.v.toLowerCase()] = val && val.t === 'id' ? val.v : '';
            pos += 3;
          } else { pos++; }
        }
        pos++;
      }
      return out;
    }
    function setLabel(ctx, v) {
      if (ctx.top) { b.g.title = oneLine(v); return; }
      if (!ctx.cluster) { return; }
      b.g.groups.forEach(function (gr) { if (gr.id === ctx.gid) { gr.label = oneLine(v) || gr.label; } });
    }
    function subgraph(ctx) {
      var name = '';
      if (isKw(peek(), 'subgraph')) {
        pos++;
        if (peek() && peek().t === 'id') { name = peek().v; pos++; }
      }
      if (!peek() || peek().t !== '{') { return []; }
      pos++;
      var cluster = /^cluster/i.test(name);
      if (cluster) { b.group(name, name, ctx.group); }
      var inner = { group: cluster ? name : ctx.group, ids: [], cluster: cluster, gid: name, top: false };
      body(inner);
      inner.ids.forEach(function (id) { ctx.ids.push(id); });
      return inner.ids.slice();
    }
    function endpoint(ctx) {
      var t = peek();
      if (!t) { return []; }
      if (isKw(t, 'subgraph') || t.t === '{') { return subgraph(ctx); }
      pos++;
      if (t.t !== 'id') { return []; }
      while (peek() && peek().t === ':' && peek(1) && peek(1).t === 'id') { pos += 2; }
      b.node(t.v, '', ctx.group);
      ctx.ids.push(t.v);
      return [t.v];
    }
    function stmt(ctx) {
      var t = peek(), nx = peek(1);
      if (t.t === 'id' && !t.q && /^(?:node|edge|graph)$/i.test(t.v) && nx && nx.t === '[') {
        pos++;
        var at = attrs();
        if (/^graph$/i.test(t.v) && at.label) { setLabel(ctx, at.label); }
        return;
      }
      if (t.t === 'id' && nx && nx.t === '=') {
        var val = peek(2);
        pos += 3;
        if (t.v.toLowerCase() === 'label' && val && val.t === 'id') { setLabel(ctx, val.v); }
        return;
      }
      var chain = [endpoint(ctx)];
      while (peek() && peek().t === 'edge') { pos++; chain.push(endpoint(ctx)); }
      var at2 = peek() && peek().t === '[' ? attrs() : {};
      if (chain.length === 1) {
        if (at2.label) { chain[0].forEach(function (id) { b.node(id, at2.label, ctx.group); }); }
        return;
      }
      for (var i = 0; i < chain.length - 1; i++) {
        chain[i].forEach(function (a) { chain[i + 1].forEach(function (c) { b.edge(a, c, at2.label); }); });
      }
    }
    function body(ctx) {
      while (pos < tk.length) {
        var t = peek();
        if (t.t === '}') { pos++; return; }
        if (t.t === ';' || t.t === ',') { pos++; continue; }
        stmt(ctx);
      }
    }
    body({ group: '', ids: [], cluster: false, gid: '', top: true });
    return b.g;
  }

  // ── mind map files ──────────────────────────────────────────────────────────────────────────────
  function parseMindFile(text) {
    var s = str(text).trim().replace(/^```\s*json[^\n]*\n/i, '').replace(/```\s*$/, '');
    var j = JSON.parse(s);
    var root = j && typeof j === 'object' && j.root && typeof j.root === 'object' ? j.root : j;
    if (!root || typeof root !== 'object' || Array.isArray(root)) { return { error: 'This file has no mind map in it.' }; }
    function conv(n, depth) {
      var kids = depth > MAX_DEPTH || !Array.isArray(n.children) ? [] : n.children.filter(function (c) { return c && typeof c === 'object'; });
      return { text: str(n.text), note: [str(n.details), str(n.note)].map(oneLine).filter(Boolean).join(' — '), children: kids.map(function (c) { return conv(c, depth + 1); }) };
    }
    var g = fromTree(conv(root, 0), 'mindmap');
    if (!g.title && typeof j.title === 'string') { g.title = oneLine(j.title); }
    return g;
  }

  // ── reading a pasted diagram ────────────────────────────────────────────────────────────────────
  var READ_FORMATS = ['mermaid', 'plantuml', 'dot', 'mindmap'];
  /** 'mermaid' | 'plantuml' | 'dot' | 'mindmap' | '' for a pasted text (the file name helps when the text does not say). */
  function detect(text, name) {
    var t = str(text).replace(/^\uFEFF/, '').trim(), n = str(name).toLowerCase();
    if (!t) { return ''; }
    var fence = /^```\s*([A-Za-z]+)/.exec(t);
    if (fence) {
      var f = fence[1].toLowerCase();
      if (f === 'mermaid') { return 'mermaid'; }
      if (f === 'plantuml' || f === 'puml' || f === 'uml') { return 'plantuml'; }
      if (f === 'dot' || f === 'graphviz' || f === 'gv') { return 'dot'; }
      if (f === 'json') { return 'mindmap'; }
    }
    if (/^[\[{]/.test(t)) {
      try {
        var j = JSON.parse(t);
        return j && typeof j === 'object' && ((j.root && typeof j.root === 'object') || typeof j.text === 'string' || j.format === 'sne-mindmap') ? 'mindmap' : '';
      } catch (e) { return ''; }
    }
    if (/^[ \t]*@start[a-z]+/im.test(t)) { return 'plantuml'; }
    var lines = t.replace(/\/\*[\s\S]*?\*\//g, '').trim().replace(/\r\n?/g, '\n').split('\n'), i = 0;
    while (i < lines.length && (!lines[i].trim() || /^\s*(?:\/\/|#|\/\*|\*|%%)/.test(lines[i]))) { i++; }
    var head = (lines[i] || '').trim(), rest = lines.slice(i).join('\n');
    if (head === '---' || /^graph\s+(?:TB|TD|BT|RL|LR)\b/.test(head) || /^flowchart\b/.test(head)) { return 'mermaid'; }
    if (/^(?:strict\s+)?(?:digraph|graph)\s*(?:"[^"]*"|[^\s{;]+)?\s*\{/i.test(rest)) { return 'dot'; }
    if (mermaidKind(t)) { return 'mermaid'; }
    if (/\.(?:mmd|mermaid)$/.test(n)) { return 'mermaid'; }
    if (/\.(?:puml|plantuml|pu|wsd|iuml)$/.test(n)) { return 'plantuml'; }
    if (/\.(?:dot|gv)$/.test(n)) { return 'dot'; }
    return '';
  }
  /**
   * Reads a diagram: {graph, format, type, notes, error}. Never throws; error says what is wrong and graph is null then.
   * o: {format ('mermaid' | 'plantuml' | 'dot' | 'mindmap'; default: detected), name (the file name, a hint)}
   */
  function parse(text, o) {
    o = o || {};
    var src = str(text).replace(/^\uFEFF/, '');
    var format = has(READ_FORMATS, o.format) ? o.format : detect(src, o.name);
    var res = { graph: null, format: format, type: '', notes: [], error: '' };
    if (!src.trim()) { res.error = 'Paste a diagram first.'; return res; }
    if (!format) { res.error = 'This does not look like Mermaid, PlantUML, Graphviz DOT or a mind map file.'; return res; }
    var g;
    try {
      g = format === 'mermaid' ? parseMermaid(src) : format === 'plantuml' ? parsePlantUml(src) : format === 'dot' ? parseDot(src) : parseMindFile(src);
    } catch (e) {
      res.error = 'The diagram could not be read' + (e && e.message ? ' (' + e.message + ').' : '.');
      return res;
    }
    if (g && g.error) { res.error = g.error; return res; }
    if (!g || !g.nodes.length) { res.error = 'The diagram has no boxes to turn into places.'; return res; }
    res.graph = g;
    res.type = g.type;
    res.notes = g.notes.slice();
    return res;
  }

  return {
    __v: 1, FORMATS: FORMATS, READ_FORMATS: READ_FORMATS, TYPE_LABELS: TYPE_LABELS,
    // palace → diagram
    graph: graph, toMermaid: toMermaid, toPlantUml: toPlantUml, toDot: toDot, toMindMapObject: toMindMapObject, toMindMap: toMindMap, exportAs: exportAs,
    // diagram → palace
    newGraph: newGraph, fromTree: fromTree, detect: detect, parse: parse, parseMermaid: parseMermaid, parsePlantUml: parsePlantUml, parseDot: parseDot, parseMindFile: parseMindFile,
    order: order, route: route, summary: summary, seed: seed, toPalace: toPalace, appendSeed: appendSeed, typeLabel: typeLabel
  };
}));
