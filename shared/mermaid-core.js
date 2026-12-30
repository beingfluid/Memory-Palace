/**
 * 🧜 Mermaid helpers — pure (no DOM, no network). Classic script (self.SNEMermaid) + module.exports.
 * Used by the Mermaid editor (mermaid-editor/), the "Convert to …" helper (shared/diagram-convert.js) and SNEHandoff.
 *
 *   TYPES                       every diagram type the bundled Mermaid (libs/mermaid, 11.17) draws: id, label, header
 *                               regex, a sample and a short syntax cheat sheet ({code, desc})
 *   extract(text)               the Mermaid source of a text (first ```mermaid fence, else the text), trimmed at the end
 *   typeOf(text)                type id of the first diagram line ('' = not Mermaid); skips --- front matter, %% lines
 *   isMermaid(text, name)       true for .mmd / .mermaid names or a known header line
 *   errorLine(err, text)        1-based line of a Mermaid parse error (hash.loc / "line N" in the message) or 0
 *   toMarkdown(text)            ```mermaid block
 *   parseFlowchart(text)        → {dir, nodes [{id, label, shape, group}], edges [{from, to, label, dashed, head}], groups [{id, label, parent}]}
 *   toDot(text)                 flowchart → Graphviz DOT (local; null for other types)
 *   toGraph(text)               flowchart → the {nodes, edges} shape of SNEDrawio.fromGraph (+ dir)
 *   toPlantUml(text)            flowchart / sequence / mindmap → PlantUML (local; null for other types → use ✨)
 *   parseMindmap(text)          → {root: {text, shape, children}} (indentation based)
 *   mindmapToMap(text, Mind)    → a 🧠 mind map in the shared contract shape (docs/mindmap/model-contract.md); uses
 *                               SNEMindIO / SNEMind when given / loaded, else builds the plain contract object
 *   mapToMindmap(map)           → {text, notes} Mermaid mindmap of a contract map (notes: what Mermaid can't keep)
 * Nothing here cuts text; labels are escaped for the target syntax, never shortened.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEMermaid = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function str(v) { return v === undefined || v === null ? '' : String(v); }

  // ---------------------------------------------------------------- types, samples, cheat sheets

  var TYPES = [
    { id: 'flowchart', label: 'Flowchart', re: /^(flowchart|graph)\b/,
      sample: 'flowchart LR\n    A[Request raised] --> B{Approved?}\n    B -->|Yes| C[Fulfil]\n    B -->|No| D[Close as rejected]\n    C --> E([Done])\n',
      help: [{ code: 'flowchart LR', desc: 'direction TB / TD / BT / RL / LR' }, { code: 'A[Box] --> B(Rounded)', desc: 'nodes + arrow' },
        { code: 'B{Decision} -->|Yes| C', desc: 'labelled arrow' }, { code: 'C -.-> D', desc: 'dotted arrow' }, { code: 'D ==> E', desc: 'thick arrow' },
        { code: 'E((Circle)) --- F[(Database)]', desc: 'line without a head' }, { code: 'subgraph Lane[Service desk]\n    X --> Y\nend', desc: 'group / lane' },
        { code: 'classDef hot fill:#fce7f3,stroke:#e20074\nclass A hot', desc: 'style a node' }] },
    { id: 'sequence', label: 'Sequence', re: /^sequenceDiagram\b/,
      sample: 'sequenceDiagram\n    actor User\n    participant Portal\n    participant SN as ServiceNow\n    User->>Portal: Submit request\n    Portal->>SN: Create RITM\n    SN-->>Portal: RITM0010001\n    Portal-->>User: Confirmation\n',
      help: [{ code: 'participant A as Alice', desc: 'participant with a label' }, { code: 'actor U as User', desc: 'person' },
        { code: 'A->>B: request', desc: 'solid arrow' }, { code: 'B-->>A: reply', desc: 'dashed reply' }, { code: 'A-)B: async', desc: 'async message' },
        { code: 'Note right of A: text', desc: 'note' }, { code: 'alt ok\n    A->>B: yes\nelse failed\n    A->>B: no\nend', desc: 'alternatives' },
        { code: 'loop Every hour\n    A->>B: poll\nend', desc: 'loop' }, { code: 'autonumber', desc: 'number the messages' }] },
    { id: 'class', label: 'Class', re: /^classDiagram(-v2)?\b/,
      sample: 'classDiagram\n    class Task {\n        +String number\n        +String state\n        +assign(user)\n    }\n    class Incident {\n        +int priority\n    }\n    Task <|-- Incident\n',
      help: [{ code: 'class A {\n    +String name\n    +run()\n}', desc: 'class with members' }, { code: 'A <|-- B', desc: 'inheritance' },
        { code: 'A *-- B', desc: 'composition' }, { code: 'A o-- B', desc: 'aggregation' }, { code: 'A --> B : uses', desc: 'association' }, { code: 'A "1" --> "*" B', desc: 'cardinality' }] },
    { id: 'state', label: 'State', re: /^stateDiagram(-v2)?\b/,
      sample: 'stateDiagram-v2\n    [*] --> New\n    New --> InProgress\n    InProgress --> OnHold\n    OnHold --> InProgress\n    InProgress --> Resolved\n    Resolved --> Closed\n    Closed --> [*]\n',
      help: [{ code: '[*] --> First', desc: 'start' }, { code: 'A --> B : event', desc: 'transition' }, { code: 'state Busy {\n    [*] --> Working\n}', desc: 'composite state' },
        { code: 'state choice <<choice>>', desc: 'choice' }, { code: 'note right of A : text', desc: 'note' }] },
    { id: 'er', label: 'Entity relationship', re: /^erDiagram\b/,
      sample: 'erDiagram\n    USER ||--o{ INCIDENT : opens\n    INCIDENT }o--|| CMDB_CI : affects\n    INCIDENT {\n        string number\n        int priority\n    }\n',
      help: [{ code: 'A ||--o{ B : has', desc: 'one to zero-or-many' }, { code: 'A }|--|{ B : links', desc: 'many to many' },
        { code: 'A {\n    string name PK\n    string owner FK\n}', desc: 'attributes, keys' }] },
    { id: 'gantt', label: 'Gantt', re: /^gantt\b/,
      sample: 'gantt\n    title Release plan\n    dateFormat YYYY-MM-DD\n    section Build\n    Design      :a1, 2026-11-02, 5d\n    Develop     :a2, after a1, 10d\n    section Test\n    ATF and UAT :after a2, 7d\n',
      help: [{ code: 'dateFormat YYYY-MM-DD', desc: 'date format' }, { code: 'section Build', desc: 'section' }, { code: 'Task :t1, 2026-11-02, 5d', desc: 'task with start + length' },
        { code: 'Next :after t1, 3d', desc: 'after another task' }, { code: 'Release :milestone, m1, 2026-12-01, 0d', desc: 'milestone' }, { code: 'Done :done, d1, 2026-10-01, 2d', desc: 'done / active / crit' }] },
    { id: 'pie', label: 'Pie', re: /^pie\b/,
      sample: 'pie title Incidents by priority\n    "P1" : 4\n    "P2" : 12\n    "P3" : 30\n',
      help: [{ code: 'pie title Text', desc: 'title' }, { code: '"Label" : 42', desc: 'slice' }, { code: 'pie showData', desc: 'show the values' }] },
    { id: 'mindmap', label: 'Mind map', re: /^mindmap\b/,
      sample: 'mindmap\n  root((Release))\n    Scope\n      Stories\n      Defects\n    Risks\n      Upgrade\n    Testing\n      ATF\n',
      help: [{ code: 'root((Centre))', desc: 'central topic (circle)' }, { code: '  Child', desc: 'indent = one level deeper' },
        { code: 'id[Square]', desc: 'square' }, { code: 'id(Rounded)', desc: 'rounded' }, { code: 'id{{Hexagon}}', desc: 'hexagon' }, { code: 'id))Bang((', desc: 'bang' }] },
    { id: 'timeline', label: 'Timeline', re: /^timeline\b/,
      sample: 'timeline\n    title Upgrade\n    2026-Q1 : Plan : Clone\n    2026-Q2 : Test\n    2026-Q3 : Go live\n',
      help: [{ code: 'title Text', desc: 'title' }, { code: '2026 : Event : Another', desc: 'period with events' }, { code: 'section Phase', desc: 'group periods' }] },
    { id: 'journey', label: 'User journey', re: /^journey\b/,
      sample: 'journey\n    title Raise a request\n    section Portal\n      Find the item: 4: User\n      Fill the form: 3: User\n    section Fulfilment\n      Approve: 3: Manager\n      Deliver: 5: Agent\n',
      help: [{ code: 'section Name', desc: 'stage' }, { code: 'Step: 5: Actor, Other', desc: 'step: score 1-5: actors' }] },
    { id: 'gitgraph', label: 'Git graph', re: /^gitGraph\b/,
      sample: 'gitGraph\n    commit\n    branch feature\n    checkout feature\n    commit\n    checkout main\n    merge feature\n    commit\n',
      help: [{ code: 'commit id: "fix"', desc: 'commit' }, { code: 'branch feature', desc: 'branch' }, { code: 'checkout main', desc: 'switch' }, { code: 'merge feature', desc: 'merge' }] },
    { id: 'quadrant', label: 'Quadrant chart', re: /^quadrantChart\b/,
      sample: 'quadrantChart\n    title Effort vs value\n    x-axis Low effort --> High effort\n    y-axis Low value --> High value\n    quadrant-1 Plan\n    quadrant-2 Do now\n    quadrant-3 Skip\n    quadrant-4 Later\n    Self-service: [0.3, 0.8]\n    Reporting: [0.7, 0.6]\n',
      help: [{ code: 'x-axis Low --> High', desc: 'axis labels' }, { code: 'quadrant-1 Text', desc: 'quadrant names 1-4' }, { code: 'Point: [0.4, 0.7]', desc: 'point (0-1)' }] },
    { id: 'sankey', label: 'Sankey', re: /^sankey(-beta)?\b/,
      sample: 'sankey-beta\nEmail,Service Desk,40\nPortal,Service Desk,60\nService Desk,Resolved,85\nService Desk,Escalated,15\n',
      help: [{ code: 'source,target,value', desc: 'one flow per line (CSV)' }] },
    { id: 'xychart', label: 'XY chart', re: /^xychart(-beta)?\b/,
      sample: 'xychart-beta\n    title "Tickets per month"\n    x-axis [Jan, Feb, Mar, Apr]\n    y-axis "Tickets" 0 --> 120\n    bar [80, 95, 70, 110]\n    line [80, 95, 70, 110]\n',
      help: [{ code: 'x-axis [a, b, c]', desc: 'categories' }, { code: 'y-axis "Label" 0 --> 100', desc: 'value range' }, { code: 'bar [1, 2, 3]', desc: 'bars' }, { code: 'line [1, 2, 3]', desc: 'line' }] },
    { id: 'block', label: 'Block', re: /^block(-beta)?\b/,
      sample: 'block-beta\n    columns 3\n    Portal Gateway Instance\n',
      help: [{ code: 'columns 3', desc: 'grid columns' }, { code: 'a["Label"] b c', desc: 'blocks' }, { code: 'a --> b', desc: 'arrow' }] },
    { id: 'c4', label: 'C4', re: /^C4(Context|Container|Component|Dynamic|Deployment)\b/,
      sample: 'C4Context\n    title Request system\n    Person(user, "Employee")\n    System(sn, "ServiceNow")\n    System_Ext(hr, "HR system")\n    Rel(user, sn, "Raises requests")\n    Rel(sn, hr, "Reads employee data")\n',
      help: [{ code: 'Person(id, "Name")', desc: 'person' }, { code: 'System(id, "Name", "Text")', desc: 'system' }, { code: 'System_Ext(id, "Name")', desc: 'external system' },
        { code: 'Rel(a, b, "uses")', desc: 'relation' }, { code: 'Boundary(b, "Name") {\n    System(x, "X")\n}', desc: 'boundary' }] },
    { id: 'requirement', label: 'Requirement', re: /^requirementDiagram\b/,
      sample: 'requirementDiagram\n    requirement fast_response {\n        id: 1\n        text: Respond within 4 hours\n        risk: medium\n        verifymethod: test\n    }\n    element sla_def {\n        type: SLA definition\n    }\n    sla_def - satisfies -> fast_response\n',
      help: [{ code: 'requirement name {\n    id: 1\n    text: ...\n    risk: low\n    verifymethod: test\n}', desc: 'requirement' }, { code: 'element name {\n    type: ...\n}', desc: 'element' }, { code: 'a - satisfies -> b', desc: 'relation' }] },
    { id: 'architecture', label: 'Architecture', re: /^architecture(-beta)?\b/,
      sample: 'architecture-beta\n    group cloud(cloud)[Cloud]\n    service api(server)[API] in cloud\n    service db(database)[Database] in cloud\n    api:R --> L:db\n',
      help: [{ code: 'group g(cloud)[Name]', desc: 'group' }, { code: 'service s(server)[Name] in g', desc: 'service (server, database, disk, internet, cloud)' }, { code: 'a:R --> L:b', desc: 'edge with sides' }] },
    { id: 'kanban', label: 'Kanban', re: /^kanban\b/,
      sample: 'kanban\n  todo[To do]\n    t1[Write story]\n  doing[In progress]\n    t2[Build flow]\n  done[Done]\n    t3[Deploy]\n',
      help: [{ code: 'col[Column]', desc: 'column' }, { code: '  card[Card text]', desc: 'card (indented)' }] },
    { id: 'packet', label: 'Packet', re: /^packet(-beta)?\b/,
      sample: 'packet-beta\n    0-15: "Source port"\n    16-31: "Destination port"\n    32-63: "Sequence number"\n',
      help: [{ code: '0-15: "Field"', desc: 'bit range' }] }
  ];
  var BY_ID = {};
  TYPES.forEach(function (t) { BY_ID[t.id] = t; });

  // ---------------------------------------------------------------- detection

  function extract(text) {
    var s = str(text);
    var m = /```\s*mermaid[^\n]*\r?\n([\s\S]*?)```/i.exec(s);
    var body = m ? m[1] : s;
    return body.replace(/\r\n?/g, '\n').replace(/\s+$/, '') + '\n';
  }
  /** The first line that says what the diagram is (skips front matter, %% comments / directives, blank lines). */
  function headerLine(text) {
    var lines = str(text).replace(/\r\n?/g, '\n').split('\n'), i = 0;
    while (i < lines.length && !lines[i].trim()) { i++; }
    if (i < lines.length && lines[i].trim() === '---') {
      i++;
      while (i < lines.length && lines[i].trim() !== '---') { i++; }
      i++;
    }
    for (; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t || /^%%/.test(t)) { continue; }
      return t;
    }
    return '';
  }
  function typeOf(text) {
    var h = headerLine(extract(text));
    for (var i = 0; i < TYPES.length; i++) { if (TYPES[i].re.test(h)) { return TYPES[i].id; } }
    return '';
  }
  function isMermaid(text, name) {
    if (/\.(mmd|mermaid)$/i.test(str(name))) { return true; }
    var s = str(text).trim();
    if (/^```\s*mermaid\b/i.test(s)) { return true; }
    if (!s) { return false; }
    var h = headerLine(s);
    // "graph {" is Graphviz; Mermaid needs a direction or a line break
    if (/^graph\b/.test(h) && !/^graph\s+(TB|TD|BT|RL|LR)\b/.test(h) && !/^graph\s*$/.test(h)) { return false; }
    return !!typeOf(s);
  }
  function errorLine(err, text) {
    if (!err) { return 0; }
    var h = err.hash || (err.error && err.error.hash);
    if (h && h.loc && h.loc.first_line) { return +h.loc.first_line; }
    if (h && typeof h.line === 'number') { return h.line + 1; }
    var m = /(?:on\s+)?line\s+(\d+)/i.exec(str(err.message || err.str || err));
    if (m) { return +m[1]; }
    // Langium parsers (newer types): "at line X" / "Line X, column Y"
    var n = /(\d+):(\d+)/.exec(str(err.message || ''));
    if (n && text && +n[1] <= str(text).split('\n').length) { return +n[1]; }
    return 0;
  }
  function toMarkdown(text) { return '```mermaid\n' + extract(text) + '```\n'; }

  // ---------------------------------------------------------------- flowchart parser

  // shape openers, longest first, and how they close
  var OPEN = [['(((', ')))', 'doublecircle'], ['([', '])', 'stadium'], ['[[', ']]', 'subroutine'], ['[(', ')]', 'database'], ['((', '))', 'circle'],
    ['{{', '}}', 'hexagon'], ['[/', '/]', 'parallelogram'], ['[\\', '\\]', 'parallelogram'], ['(', ')', 'rounded'], ['[', ']', 'box'], ['{', '}', 'diamond'], ['>', ']', 'flag']];
  var ID_RE = /^[A-Za-z0-9_À-￿][A-Za-z0-9_\-.$À-￿]*/;
  var KEYWORDS = /^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr|%%)\b/;

  function cleanLabel(s) {
    var t = str(s).trim();
    if (/^".*"$/.test(t)) { t = t.slice(1, -1); }
    if (/^`.*`$/.test(t)) { t = t.slice(1, -1); }
    return t.replace(/<br\s*\/?>/gi, '\n').replace(/#quot;/g, '"').replace(/#amp;/g, '&').replace(/#lt;/g, '<').replace(/#gt;/g, '>').replace(/#35;/g, '#');
  }
  /** Reads one node at s[i]: {id, label, shape, end} or null. */
  function readNode(s, i) {
    var m = ID_RE.exec(s.slice(i));
    if (!m) { return null; }
    var id = m[0], j = i + id.length;
    var cut = id.search(/--|-\.|\.-|==|~~/);
    if (cut > 0) { id = id.slice(0, cut); j = i + id.length; }
    // a trailing "-" or "." belongs to an arrow (A-->B, A-.->B)
    while (/[-.]$/.test(id) && id.length > 1) { id = id.slice(0, -1); j--; }
    var label = null, shape = '';
    for (var k = 0; k < OPEN.length; k++) {
      var o = OPEN[k];
      if (s.substr(j, o[0].length) !== o[0]) { continue; }
      var start = j + o[0].length, close;
      if (s.charAt(start) === '"') {
        var q = s.indexOf('"', start + 1);
        close = q < 0 ? -1 : s.indexOf(o[1], q + 1);
      } else {
        close = s.indexOf(o[1], start);
        if (o[0] === '[/' || o[0] === '[\\') { var alt = s.indexOf(o[0] === '[/' ? '\\]' : '/]', start); if (alt >= 0 && (close < 0 || alt < close)) { close = alt; } }
      }
      if (close < 0) { continue; }
      label = cleanLabel(s.slice(start, close));
      shape = o[2];
      j = close + o[1].length;
      break;
    }
    // new shape syntax A@{ shape: rect, label: "x" }
    if (label === null && s.substr(j, 2) === '@{') {
      var e = s.indexOf('}', j);
      if (e > 0) {
        var body = s.slice(j + 2, e), lm = /label\s*:\s*"([^"]*)"/.exec(body) || /label\s*:\s*([^,}]+)/.exec(body);
        if (lm) { label = cleanLabel(lm[1]); }
        var sm = /shape\s*:\s*([\w-]+)/.exec(body);
        if (sm) { shape = sm[1]; }
        j = e + 1;
      }
    }
    var cm = /^:::[\w-]+/.exec(s.slice(j));
    if (cm) { j += cm[0].length; }
    return { id: id, label: label, shape: shape, end: j };
  }
  var ARROW_RE = /^(<|x|o)?(-{2,}|={2,}|-?\.+-|-\.(?=\s)|~{3,})(>|x|o)?/;
  var TEXT_END_RE = /\s(-{2,}>|-{3,}|={2,}>|={3,}|\.-+>|\.-+|-{2,}[xo]|={2,}[xo])(?=\s|[A-Za-z0-9_"À-￿]|$)/;
  /** Reads one arrow at s[i]: {label, dashed, head, end} or null. */
  function readArrow(s, i) {
    var rest = s.slice(i), m = ARROW_RE.exec(rest);
    if (!m) { return null; }
    var tok = m[0], body = m[2];
    // "x" / "o" heads only when not the start of the next node id
    if ((m[3] === 'x' || m[3] === 'o') && /[A-Za-z0-9_]/.test(rest.charAt(tok.length))) { tok = tok.slice(0, -1); m[3] = ''; }
    var a = { label: '', dashed: /\./.test(body), head: !!m[3] || /[>]$/.test(tok), invisible: /^~/.test(body), end: i + tok.length };
    // text form: A -- text --> B / A -. text .-> B / A == text ==> B
    if (!m[3] && (body === '--' || body === '==' || /^-\.$/.test(body) || body === '-.')) {
      var after = rest.slice(tok.length), t = TEXT_END_RE.exec(after);
      if (t) {
        a.label = cleanLabel(after.slice(0, t.index));
        var closeTok = t[1];
        a.dashed = a.dashed || /\./.test(closeTok);
        a.head = /[>xo]$/.test(closeTok);
        a.end = i + tok.length + t.index + 1 + closeTok.length;
        return a;
      }
    }
    var p = /^\s*\|([^|]*)\|/.exec(s.slice(a.end));
    if (p) { a.label = cleanLabel(p[1]); a.end += p[0].length; }
    return a;
  }
  function skipWs(s, i) { while (i < s.length && /\s/.test(s.charAt(i))) { i++; } return i; }

  function parseFlowchart(text) {
    var src = extract(text), lines = src.split('\n'), out = { dir: 'TB', nodes: [], edges: [], groups: [] };
    var byId = {}, stack = [], gi = 0;
    function addNode(n) {
      var cur = stack.length ? stack[stack.length - 1] : '';
      if (!byId[n.id]) { byId[n.id] = { id: n.id, label: n.label != null ? n.label : n.id, shape: n.shape || 'box', group: cur }; out.nodes.push(byId[n.id]); }
      else if (n.label != null) { byId[n.id].label = n.label; if (n.shape) { byId[n.id].shape = n.shape; } }
      if (byId[n.id] && !byId[n.id].group && cur && n.label != null) { byId[n.id].group = cur; }
      return n.id;
    }
    var started = false;
    lines.forEach(function (raw) {
      raw.split(/;\s*(?=(?:[^"]*"[^"]*")*[^"]*$)/).forEach(function (part) {
        var line = part.trim();
        if (!line || /^%%/.test(line)) { return; }
        if (!started) {
          var h = /^(flowchart|graph)\b\s*(TB|TD|BT|RL|LR)?/.exec(line);
          if (h) { started = true; out.dir = h[2] === 'TD' ? 'TB' : (h[2] || 'TB'); return; }
          if (line === '---' || /^\w+:/.test(line)) { return; }
        }
        var sg = /^subgraph\s+(.*)$/.exec(line);
        if (sg) {
          var spec = sg[1].trim(), gid, glabel;
          var sm = /^([A-Za-z0-9_\-]+)\s*\[(.*)\]\s*$/.exec(spec);
          if (sm) { gid = sm[1]; glabel = cleanLabel(sm[2]); } else { glabel = cleanLabel(spec); gid = /^[A-Za-z0-9_\-]+$/.test(spec) ? spec : 'sg' + (++gi); }
          out.groups.push({ id: gid, label: glabel, parent: stack.length ? stack[stack.length - 1] : '' });
          stack.push(gid);
          return;
        }
        if (line === 'end') { stack.pop(); return; }
        if (KEYWORDS.test(line)) {
          var d = /^direction\s+(TB|TD|BT|RL|LR)/.exec(line);
          if (d && !stack.length) { out.dir = d[1] === 'TD' ? 'TB' : d[1]; }
          return;
        }
        // node group (& node)* (arrow node group)*
        var i = 0, prev = null;
        while (i < line.length) {
          i = skipWs(line, i);
          var group = [];
          for (;;) {
            var n = readNode(line, i);
            if (!n) { break; }
            group.push(addNode(n));
            i = skipWs(line, n.end);
            if (line.charAt(i) === '&') { i = skipWs(line, i + 1); continue; }
            break;
          }
          if (!group.length) { break; }
          if (prev && prev.arrow) {
            prev.ids.forEach(function (a) {
              group.forEach(function (b) {
                if (!prev.arrow.invisible) { out.edges.push({ from: a, to: b, label: prev.arrow.label, dashed: prev.arrow.dashed, head: prev.arrow.head }); }
              });
            });
          }
          var ar = readArrow(line, i);
          if (!ar) { break; }
          prev = { ids: group, arrow: ar };
          i = ar.end;
        }
      });
    });
    return out;
  }

  // ---------------------------------------------------------------- → DOT / draw.io graph / PlantUML

  function dq(s) { return '"' + str(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"'; }
  var DOT_SHAPE = { box: 'box', rounded: 'box', stadium: 'box', subroutine: 'box', database: 'cylinder', circle: 'circle', doublecircle: 'doublecircle',
    hexagon: 'hexagon', parallelogram: 'parallelogram', diamond: 'diamond', flag: 'cds' };
  function toDot(text) {
    if (typeOf(text) !== 'flowchart') { return null; }
    var g = parseFlowchart(text), L = [];
    L.push('digraph G {');
    L.push('  rankdir=' + g.dir + ';');
    L.push('  node [shape=box, style="rounded,filled", fillcolor="#fce7f3", color="#e20074", fontname="Arial", fontsize=12];');
    L.push('  edge [color="#9d174d", fontname="Arial", fontsize=10];');
    var kids = {};
    g.groups.forEach(function (gr) { (kids[gr.parent] = kids[gr.parent] || []).push(gr); });
    var members = {};
    g.nodes.forEach(function (n) { (members[n.group] = members[n.group] || []).push(n); });
    function nodeLine(n, ind) {
      var sh = DOT_SHAPE[n.shape] || 'box', st = n.shape === 'box' ? 'filled' : 'rounded,filled';
      if (sh !== 'box') { st = 'filled'; }
      return ind + dq(n.id) + ' [label=' + dq(n.label) + (sh !== 'box' ? ', shape=' + sh : '') + ', style="' + st + '"];';
    }
    var ci = 0;
    function emit(groupId, ind) {
      (members[groupId] || []).forEach(function (n) { L.push(nodeLine(n, ind)); });
      (kids[groupId] || []).forEach(function (gr) {
        L.push(ind + 'subgraph cluster_' + (ci++) + ' {');
        L.push(ind + '  label=' + dq(gr.label) + '; style="rounded"; color="#e20074"; fontname="Arial";');
        emit(gr.id, ind + '  ');
        L.push(ind + '}');
      });
    }
    emit('', '  ');
    g.edges.forEach(function (e) {
      var at = [];
      if (e.label) { at.push('label=' + dq(e.label)); }
      if (e.dashed) { at.push('style=dashed'); }
      if (!e.head) { at.push('arrowhead=none'); }
      L.push('  ' + dq(e.from) + ' -> ' + dq(e.to) + (at.length ? ' [' + at.join(', ') + ']' : '') + ';');
    });
    L.push('}');
    return L.join('\n') + '\n';
  }
  var DRAWIO_SHAPE = { diamond: 'rhombus', database: 'cylinder3', circle: 'ellipse', doublecircle: 'doubleEllipse', hexagon: 'hexagon', parallelogram: 'parallelogram' };
  function toGraph(text) {
    if (typeOf(text) !== 'flowchart') { return null; }
    var g = parseFlowchart(text), glabel = {};
    g.groups.forEach(function (gr) { glabel[gr.id] = gr.label; });
    return {
      dir: g.dir === 'LR' || g.dir === 'RL' ? 'LR' : 'TB',
      nodes: g.nodes.map(function (n) { return { id: n.id, label: n.label, group: n.group ? glabel[n.group] || n.group : '', shape: DRAWIO_SHAPE[n.shape] || '' }; }),
      edges: g.edges.map(function (e) { return { from: e.from, to: e.to, label: e.label, dashed: e.dashed }; })
    };
  }

  function pq(s) { return '"' + str(s).replace(/"/g, '\'').replace(/\n/g, '\\n') + '"'; }
  function puId(s) { return str(s).replace(/[^A-Za-z0-9_]/g, '_') || 'n'; }
  var PU_SHAPE = { diamond: 'hexagon', database: 'database', circle: 'circle', doublecircle: 'circle', hexagon: 'hexagon', stadium: 'usecase', flag: 'card', parallelogram: 'card' };
  function flowToPlantUml(text) {
    var g = parseFlowchart(text), L = ['@startuml'];
    if (g.dir === 'LR' || g.dir === 'RL') { L.push('left to right direction'); }
    L.push('skinparam shadowing false');
    L.push('skinparam defaultFontName Arial');
    var kids = {}, members = {};
    g.groups.forEach(function (gr) { (kids[gr.parent] = kids[gr.parent] || []).push(gr); });
    g.nodes.forEach(function (n) { (members[n.group] = members[n.group] || []).push(n); });
    function emit(groupId, ind) {
      (members[groupId] || []).forEach(function (n) { L.push(ind + (PU_SHAPE[n.shape] || 'rectangle') + ' ' + pq(n.label) + ' as ' + puId(n.id)); });
      (kids[groupId] || []).forEach(function (gr) {
        L.push(ind + 'rectangle ' + pq(gr.label) + ' as ' + puId('grp_' + gr.id) + ' {');
        emit(gr.id, ind + '  ');
        L.push(ind + '}');
      });
    }
    emit('', '');
    g.edges.forEach(function (e) {
      var arrow = e.dashed ? (e.head ? '..>' : '..') : (e.head ? '-->' : '--');
      L.push(puId(e.from) + ' ' + arrow + ' ' + puId(e.to) + (e.label ? ' : ' + str(e.label).replace(/\n/g, '\\n') : ''));
    });
    L.push('@enduml');
    return L.join('\n') + '\n';
  }
  function seqToPlantUml(text) {
    var lines = extract(text).split('\n'), L = ['@startuml'], blocks = [], started = false;
    lines.forEach(function (raw) {
      var t = raw.trim(), ind = /^\s*/.exec(raw)[0];
      if (!t || /^%%/.test(t)) { return; }
      if (!started) { if (/^sequenceDiagram\b/.test(t)) { started = true; } return; }
      var m;
      if ((m = /^(participant|actor)\s+(\S+)\s+as\s+(.+)$/.exec(t))) { L.push(ind + m[1] + ' ' + pq(m[3]) + ' as ' + puId(m[2])); return; }
      if ((m = /^(participant|actor)\s+(.+)$/.exec(t))) { L.push(ind + m[1] + ' ' + pq(m[2]) + ' as ' + puId(m[2])); return; }
      if ((m = /^(rect)\b/.exec(t))) { blocks.push('skip'); return; }
      if ((m = /^box\b\s*(.*)$/.exec(t))) { blocks.push('box'); L.push(ind + 'box ' + pq(m[1] || '')); return; }
      if ((m = /^(loop|alt|opt|par|critical|break|group)\b\s*(.*)$/.exec(t))) { blocks.push('block'); L.push(ind + m[1] + (m[2] ? ' ' + m[2] : '')); return; }
      if ((m = /^(else|and|option)\b\s*(.*)$/.exec(t))) { L.push(ind + 'else' + (m[2] ? ' ' + m[2] : '')); return; }
      if (t === 'end') { var b = blocks.pop(); if (b === 'skip') { return; } L.push(ind + (b === 'box' ? 'end box' : 'end')); return; }
      if ((m = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(t))) { L.push(ind + 'note ' + m[1].toLowerCase() + ' ' + m[2].split(',').map(function (x) { return puId(x.trim()); }).join(', ') + ' : ' + m[3].replace(/<br\s*\/?>/gi, '\\n')); return; }
      if ((m = /^(activate|deactivate|destroy)\s+(\S+)$/.exec(t))) { L.push(ind + m[1] + ' ' + puId(m[2])); return; }
      if ((m = /^(autonumber|title)\b(.*)$/.exec(t))) { L.push(ind + m[1] + m[2]); return; }
      if ((m = /^([A-Za-z0-9_À-￿]+)\s*(<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)([^:]+?)\s*:\s*(.*)$/.exec(t))) {
        var ar = { '-->>': '-->', '->>': '->', '-->': '-->', '->': '->', '--x': '-->x', '-x': '->x', '--)': '-->>', '-)': '->>', '<<-->>': '<-->', '<<->>': '<->' }[m[2]];
        L.push(ind + puId(m[1]) + ' ' + ar + ' ' + puId(m[4]) + (m[3] === '+' ? '++' : m[3] === '-' ? '--' : '') + ' : ' + m[5].replace(/<br\s*\/?>/gi, '\\n'));
        return;
      }
      L.push(ind + "' " + t);
    });
    L.push('@enduml');
    return L.join('\n') + '\n';
  }
  function mindToPlantUml(text) {
    var mm = parseMindmap(text), L = ['@startmindmap'];
    (function walk(n, depth) {
      L.push(new Array(depth + 1).join('*') + (/\n/.test(n.text) ? ':' + n.text + ';' : ' ' + n.text));
      n.children.forEach(function (c) { walk(c, depth + 1); });
    })(mm.root, 1);
    L.push('@endmindmap');
    return L.join('\n') + '\n';
  }
  function toPlantUml(text) {
    var t = typeOf(text);
    if (t === 'flowchart') { return flowToPlantUml(text); }
    if (t === 'sequence') { return seqToPlantUml(text); }
    if (t === 'mindmap') { return mindToPlantUml(text); }
    return null;
  }

  // ---------------------------------------------------------------- mind map ⇄ 🧠 contract map

  var MM_SHAPES = [['((', '))', 'circle'], ['))', '((', 'bang'], [')', '(', 'cloud'], ['{{', '}}', 'hexagon'], ['(', ')', 'rounded'], ['[', ']', 'rect']];
  function mmNode(line) {
    var t = line.trim(), m = /^([A-Za-z0-9_\-]*)/.exec(t), id = m ? m[1] : '', rest = t.slice(id.length);
    for (var i = 0; i < MM_SHAPES.length; i++) {
      var s = MM_SHAPES[i];
      if (rest.indexOf(s[0]) === 0 && rest.lastIndexOf(s[1]) === rest.length - s[1].length && rest.length >= s[0].length + s[1].length) {
        return { text: cleanLabel(rest.slice(s[0].length, rest.length - s[1].length)), shape: s[2] };
      }
    }
    return { text: cleanLabel(t), shape: '' };
  }
  function parseMindmap(text) {
    var lines = extract(text).split('\n'), stack = [], rootNode = null, started = false;
    lines.forEach(function (raw) {
      if (!raw.trim() || /^\s*%%/.test(raw)) { return; }
      if (!started) { if (/^\s*mindmap\b/.test(raw)) { started = true; } return; }
      var t = raw.trim();
      if (/^::icon\(/.test(t) || /^:::/.test(t)) { return; }
      var indent = /^\s*/.exec(raw)[0].replace(/\t/g, '    ').length;
      var n = mmNode(t);
      n.children = [];
      if (!rootNode) { rootNode = n; stack = [{ indent: indent, node: n }]; return; }
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) { stack.pop(); }
      if (stack[stack.length - 1].indent >= indent) { stack[0].node.children.push(n); stack = [stack[0], { indent: indent, node: n }]; return; }
      stack[stack.length - 1].node.children.push(n);
      stack.push({ indent: indent, node: n });
    });
    return { root: rootNode || { text: 'Mind map', shape: 'circle', children: [] } };
  }
  var seq = 0;
  function nid() { seq++; return 'n' + Date.now().toString(36) + seq.toString(36) + Math.floor(Math.random() * 1679616).toString(36); }
  var MIND_SHAPE = { circle: 'ellipse', rect: 'rect', rounded: 'rounded', hexagon: 'hexagon', cloud: 'cloud', bang: 'cloud' };
  function mindmapToMap(text, Mind) {
    var M = Mind || (typeof self !== 'undefined' && self.SNEMind) || null;
    var mm = parseMindmap(text);
    function conv(n) {
      var o = { id: nid(), text: n.text, children: n.children.map(conv), collapsed: false };
      if (n.shape && MIND_SHAPE[n.shape]) { o.style = { shape: MIND_SHAPE[n.shape] }; }
      return o;
    }
    var map = { format: 'sne-mindmap', v: 1, id: nid().replace(/^n/, 'm'), title: mm.root.text, root: conv(mm.root), floats: [], links: [], summaries: [],
      layout: 'map', theme: 'light', background: 'none', branch: { type: 'curve' }, styles: {}, attributes: {}, presentation: [],
      meta: { source: { kind: 'mermaid', label: 'Mermaid mindmap' } } };
    if (M && typeof M.normalize === 'function') { try { var r = M.normalize(map); if (r && r.root) { return r; } } catch (e) { /* plain object */ } }
    return map;
  }
  function mmText(t, shape, id) {
    var s = str(t), plain = !/[\[\]\(\)\{\}"\n:]/.test(s) && !/^\s|\s$/.test(s) && s.length > 0;
    var body = '"' + s.replace(/"/g, '#quot;').replace(/\n/g, '<br>') + '"';
    var sh = { circle: ['((', '))'], ellipse: ['((', '))'], rect: ['[', ']'], rounded: ['(', ')'], hexagon: ['{{', '}}'], cloud: [')', '('], pill: ['(', ')'] }[shape];
    if (!sh) { return plain ? s : id + '[' + body + ']'; }
    return id + sh[0] + (plain ? s : body) + sh[1];
  }
  function mapToMindmap(map) {
    var notes = [], L = ['mindmap'], k = 0;
    if (!map || !map.root) { return { text: 'mindmap\n  root((Mind map))\n', notes: ['No central topic.'] }; }
    var lostNote = 0, lostLinks = (map.links || []).length, lostFloats = (map.floats || []).length;
    (function walk(n, depth) {
      k++;
      var shape = depth === 0 ? ((n.style && n.style.shape) || 'circle') : (n.style && n.style.shape) || '';
      if (n.note || n.details) { lostNote++; }
      L.push(new Array(depth + 2).join('  ') + mmText(n.text || '', shape, depth === 0 ? 'root' : 'n' + k));
      (n.children || []).forEach(function (c) { walk(c, depth + 1); });
    })(map.root, 0);
    if (lostNote) { notes.push(lostNote + ' note(s) / details are not part of Mermaid mind maps and were left out.'); }
    if (lostLinks) { notes.push(lostLinks + ' cross link(s) were left out.'); }
    if (lostFloats) { notes.push(lostFloats + ' free topic(s) were left out.'); }
    return { text: L.join('\n') + '\n', notes: notes };
  }

  return {
    TYPES: TYPES, byId: function (id) { return BY_ID[id] || null; }, extract: extract, typeOf: typeOf, isMermaid: isMermaid, headerLine: headerLine,
    errorLine: errorLine, toMarkdown: toMarkdown, parseFlowchart: parseFlowchart, toDot: toDot, toGraph: toGraph, toPlantUml: toPlantUml,
    parseMindmap: parseMindmap, mindmapToMap: mindmapToMap, mapToMindmap: mapToMindmap
  };
}));
