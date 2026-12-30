/**
 * SNEHandoff — one way for extension pages (tool pages, chat) to send data to another tool: "↗ Send to ▾".
 *
 *   kindOf(text, name) → 'mermaid'|'openapi'|'json'|'dot'|'plantuml'|'xml'|'csv'|'log'|'query'|'script'|'text'   (pure)
 *   targets(kind, ctx) → [{id, label, title}]   destinations that accept that kind (pure; ctx {exclude: [ids]})
 *   send(id, payload) → Promise   payload {text, name, title, tabId, table, a, b}
 *   menu(payloadFn, opts) → <button>   "↗ Send to ▾" dropdown; payloadFn() is read on click → {text, kind?, …}
 *   openJson(text, name) / compareJson(a, b, labels) / openFile(page, name, text|bytes) / bgScript(script, tabId)
 *
 * Mechanisms (all existing, all local): IndexedDB 'sne-file-handoff' (the SNEFileTools format, read by
 * json-viewer / xml-preview / zip-viewer / pdf-tools `#handoff=<key>`), localStorage hand-offs of the OpenAPI editor
 * and the API Tester, SNE_GRAPHVIZ_SHOW / SNE_PLANTUML_SHOW, SNE_BGSCRIPT_OPEN, and query parameters of the pages
 * bound to an instance tab (?tab=). Nothing leaves the browser; nothing runs on an instance.
 */
(function (root) {
  'use strict';

  // ── Pure part ──
  // 🧜 Mermaid: SNEMermaid.isMermaid when loaded (shared/mermaid-core.js), else .mmd / .mermaid / a ```mermaid fence / a known
  // header line ("graph TD" needs a direction: "graph {" is Graphviz)
  var MERMAID_HEAD = /^(flowchart\b|graph\s+(TB|TD|BT|RL|LR)\b|graph$|sequenceDiagram\b|classDiagram\b|stateDiagram\b|erDiagram\b|gantt\b|pie\b|mindmap\b|timeline\b|journey\b|gitGraph\b|quadrantChart\b|sankey(-beta)?\b|xychart(-beta)?\b|block-beta\b|C4(Context|Container|Component|Dynamic|Deployment)\b|requirementDiagram\b|architecture(-beta)?\b|kanban\b|packet(-beta)?\b)/;
  function isMermaidText(s, ext) {
    if (/^(mmd|mermaid)$/.test(ext)) { return true; }
    if (/^```\s*mermaid\b/i.test(s)) { return true; }
    if (!s) { return false; }
    if (root.SNEMermaid && root.SNEMermaid.isMermaid) { try { return !!root.SNEMermaid.isMermaid(s, ''); } catch (e) { /* fall through */ } }
    var first = s.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(function (l) { return l && !/^%%/.test(l); })[0] || '';
    return MERMAID_HEAD.test(first);
  }
  function kindOf(text, name) {
    var t = String(text == null ? '' : text), s = t.trim(), n = String(name || '').toLowerCase();
    var ext = (/\.([a-z0-9]+)$/.exec(n) || [])[1] || '';
    if (/^(drawio|dio)$/.test(ext) || /^<(mxfile|mxGraphModel)\b/.test(s)) { return 'drawio'; }
    if (/^(mm|opml|xmind|wxml|mmap)$/.test(ext) || /\.sne-mindmap\.json$/.test(n) || /^\{[\s\S]{0,300}"format"\s*:\s*"sne-mindmap"/.test(s.slice(0, 1000))) { return 'mindmap'; } // cap-ok: format sniffing on the start of the data only; nothing is cut
    if (!/^(dot|gv|puml|plantuml|pu|iuml)$/.test(ext) && isMermaidText(s, ext)) { return 'mermaid'; }
    if (/^(dot|gv)$/.test(ext) || /^(strict\s+)?(di)?graph\b[^{]*\{/i.test(s)) { return 'dot'; }
    if (/^(puml|plantuml|pu|iuml)$/.test(ext) || /^@start(uml|mindmap|gantt|wbs|json|yaml)\b/i.test(s)) { return 'plantuml'; }
    if (/^\s*(openapi|swagger)\s*:/m.test(s.slice(0, 2000)) || /^\{[\s\S]{0,400}"(openapi|swagger)"\s*:/.test(s)) { return 'openapi'; } // cap-ok: format sniffing on the start of the data only; nothing is cut
    if (ext === 'har' || /^\{[\s\S]{0,200}"log"\s*:\s*\{[\s\S]{0,2000}"entries"\s*:/.test(s.slice(0, 4000))) { return 'har'; } // cap-ok: format sniffing on the start of the data only; nothing is cut
    if (/^(graphql|gql)$/.test(ext) || /^(query|mutation|subscription|fragment)\b[\s\S]*\{/.test(s)) { return 'graphql'; }
    if (/^[\[{]/.test(s)) { try { JSON.parse(s); return 'json'; } catch (e) { /* not JSON */ } }
    if (/\}$/.test(s) && (/^\{\s*[_A-Za-z][_0-9A-Za-z]*\s*[({]/.test(s) || /^\{\s*[_A-Za-z][_0-9A-Za-z]*(\s+[_A-Za-z][_0-9A-Za-z]*)*\s*\}$/.test(s))) { return 'graphql'; }   // an anonymous GraphQL query (it did not parse as JSON above)
    if (ext === 'json' && s) { return 'json'; }
    if (/^(md|markdown)$/.test(ext)) { return 'markdown'; }
    if (/^(html|htm)$/.test(ext)) { return 'html'; }
    if (/^</.test(s) || /^(xml|xsd|wsdl|svg)$/.test(ext)) { return 'xml'; }
    if (ext === 'csv' || ext === 'tsv') { return 'csv'; }
    if (ext === 'log') { return 'log'; }
    if (/^(js|javascript)$/.test(ext) || /\b(new\s+Glide\w+|gs\.\w+\(|GlideQuery\(|current\.\w+)/.test(s)) { return 'script'; }
    if (s && s.length < 4000 && !/\s{2,}|\n/.test(s) && /^[a-z_][\w.]*(=|!=|IN|LIKE|STARTSWITH|ISEMPTY|ISNOTEMPTY|>|<)/.test(s)) { return 'query'; }
    if (s && /^[^,\n]+(,[^,\n]*)+\r?\n[^,\n]*(,[^,\n]*)+/.test(s.slice(0, 2000))) { return 'csv'; } // cap-ok: format sniffing on the start of the data only; nothing is cut
    return 'text';
  }

  var TARGETS = [
    { id: 'har-tools', label: '🧾 HAR tools', kinds: ['har'], title: 'Requests, timings, ServiceNow calls; 🛡 sanitize before sharing' },
    { id: 'json-viewer', label: '🧾 JSON viewer', kinds: ['json', 'openapi', 'har'], title: 'Open in the Enhanced JSON Viewer (table / tree / graph, AI)' },
    { id: 'schema-workbench', label: '✓ Schema workbench', kinds: ['json-schema', 'tmf-schema'], title: 'Validate payloads against this schema (JSON viewer ✓ Validate; TMF schemas keep their spec, @type subtypes followed)' },
    { id: 'api-tester-body', label: '🧪 API Tester · request body', kinds: ['json'], title: 'New API Tester request with this JSON as the body (not sent)' },
    { id: 'openapi', label: '📘 OpenAPI editor', kinds: ['openapi'], title: 'Open the spec in the OpenAPI editor' },
    { id: 'api-tester-spec', label: '🧪 API Tester · collection', kinds: ['openapi'], title: 'One request per operation in the API Tester' },
    { id: 'api-tester-request', label: 'API Tester request', kinds: ['http-request'], title: 'Review a request in the API Tester; never sent automatically' },
    { id: 'integration-builder', label: '🔌 Integration builder', kinds: ['openapi'], title: 'REST message / simulator from the spec' },
    { id: 'graphql-explorer', label: '🔺 GraphQL explorer', kinds: ['graphql'], title: 'Open the GraphQL document in a new query tab (nothing runs until you press Run)' },
    { id: 'graphviz', label: '🕸 Graphviz viewer', kinds: ['dot'], title: 'Render the DOT graph' },
    { id: 'plantuml', label: '🌱 PlantUML editor', kinds: ['plantuml'], title: 'Render the diagram' },
    { id: 'mermaid-editor', label: '🧜 Mermaid editor', kinds: ['mermaid'], title: 'Edit and render the Mermaid diagram (✨ AI; Convert to Graphviz / draw.io / PlantUML / mind map)' },
    { id: 'mindmap', label: '🧠 Mind map', kinds: ['mindmap', 'markdown'], title: 'Open as a mind map (Freeplane / XMind / OPML files open as they are; a Markdown outline becomes topics)' },
    { id: 'drawio', label: '✏️ draw.io', kinds: ['drawio', 'dot', 'plantuml'], title: 'Edit in draw.io (draw.io files open as they are; DOT / PlantUML become an editable diagram with ✨ AI)' },
    { id: 'xml-preview', label: '📄 XML / file preview', kinds: ['xml', 'html', 'drawio', 'csv', 'log', 'json'], title: 'Update sets, logs, CSV tables, risk check' },
    { id: 'docs', label: '📝 Docs', kinds: ['document', 'markdown', 'html', 'text'], title: 'Open as a document (formatting, comments, suggestions, ✨ AI); .docx / .md / .html / text' },
    { id: 'sheets', label: '📊 Sheets', kinds: ['csv', 'sheet'], title: 'Open as a spreadsheet (formulas, formats, pivot, charts, ✨ AI); .xlsx / .csv' },
    { id: 'chart-studio', label: '📈 Analytics (charts)', kinds: ['csv', 'json'], title: '📈 Analytics: interactive charts of the data (bar, line, box, heatmap, sankey…), ✨ AI chart ideas' },
    { id: 'bgscript', label: '⚡ Background Script', kinds: ['script'], title: 'Put the script into the Background Script popup of the instance tab (nothing runs until you click Run)' },
    { id: 'query-explain', label: '🧾 Query translator', kinds: ['query'], needsTable: true, title: 'Explain the encoded query and turn it into GlideRecord / GlideQuery' },
    { id: 'quick-analytics', label: '📈 Analytics dashboard', kinds: ['query'], needsTable: true, title: '📈 Analytics → Dashboard: charts of the records that match' },
    { id: 'sn-list', label: '☰ Open list', kinds: ['query'], needsTable: true, needsTab: true, title: 'The matching records as a list on the instance' },
    { id: 'code-search', label: '🔍 Code search', kinds: ['name'], title: 'Where is it used? (every script table)' },
    { id: 'refactor', label: '🔀 Rename across instance', kinds: ['name'], title: 'Rename it in every script (review first)' },
    { id: 'api-reference', label: '📚 API reference', kinds: ['name'], title: 'Script Include documentation' },
    // Files (payload.files / payload.bytes): pages that read #handoff=<key>[,<key>…]
    { id: 'image-studio', label: '🖼 Image Studio', kinds: ['image'], title: 'Crop, resize, convert, compress, redact, annotate, remove metadata, ✨ AI (✨ Generate tab: enhance with AI)' },
    { id: 'presenter', label: '🖥 Presenter · current slide', kinds: ['image', 'video'], title: 'Put the picture(s) / video on the current slide of the open deck' },
    { id: 'video-editor', label: '🎬 Video editor', kinds: ['image', 'video', 'audio'], title: 'Add to the media bin of the video editor' },
    { id: 'epub-reader', label: '📖 EPUB reader', kinds: ['epub'], title: 'Add the book to the library and open it' },
    { id: 'pdf-tools', label: '📕 PDF tools', kinds: ['pdf'], title: 'View, split, merge, remove a password…' },
    { id: 'zip-viewer', label: '🗜 ZIP viewer', kinds: ['zip', 'sheet', 'document'], title: 'Browse the files inside' },
    { id: 'image-diff', label: '🖼 Image diff', kinds: ['image'], title: 'Compare two pictures pixel by pixel (one picture goes into slot A)' }
  ];
  var FILE_PAGES = { 'json-viewer': 'json-viewer/index.html', 'xml-preview': 'xml-preview/index.html', 'zip-viewer': 'zip-viewer/index.html', 'pdf-tools': 'pdf-tools/index.html',
    presenter: 'presenter/index.html', 'video-editor': 'video-editor/index.html', 'epub-reader': 'epub-reader/index.html',
    'chart-studio': 'chart-studio/index.html', 'har-tools': 'page-inspector/index.html?view=network', 'image-diff': 'image-studio/index.html?view=compare', 'image-studio': 'image-studio/index.html', drawio: 'drawio/index.html', sheets: 'sheets/index.html',
    docs: 'docs-editor/index.html', 'print-view': 'print-view/index.html', whiteboard: 'whiteboard/index.html', 'mermaid-editor': 'mermaid-editor/index.html', mindmap: 'mindmap/index.html', 'graphql-explorer': 'graphql-explorer/index.html' };
  // Kind of a binary file by name / MIME (pure)
  function fileKind(name, mime) {
    var n = String(name || '').toLowerCase(), m = String(mime || '').toLowerCase();
    if (/^image\//.test(m) || /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(n)) { return 'image'; }
    if (/^video\//.test(m) || /\.(webm|mp4|mov|mkv|m4v|ogv)$/.test(n)) { return 'video'; }
    if (/^audio\//.test(m) || /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus)$/.test(n)) { return 'audio'; }
    if (m === 'application/epub+zip' || /\.epub$/.test(n)) { return 'epub'; }
    if (m === 'application/pdf' || /\.pdf$/.test(n)) { return 'pdf'; }
    if (/spreadsheetml/.test(m) || /\.(xlsx|xlsm)$/.test(n)) { return 'sheet'; }
    if (/wordprocessingml/.test(m) || /\.(docx|docm|dotx)$/.test(n)) { return 'document'; }
    if (/\.xmind$/.test(n)) { return 'mindmap'; }
    if (/zip/.test(m) || /\.(zip|jar|pptx|tgz|tar|gz)$/.test(n)) { return 'zip'; }
    return '';
  }
  // Keys of a hand-off hash: #handoff=k1,k2 (also after #compare&) (pure)
  function hashKeys(hash) {
    var m = /(?:^#|&)handoff=([\w,]+)/.exec(String(hash || ''));
    return m ? m[1].split(',').filter(function (k) { return /^\w{4,40}$/.test(k); }).slice(0, 50) : [];
  }
  function targets(kind, ctx) {
    ctx = ctx || {};
    var kinds = Array.isArray(kind) ? kind : [kind];
    if (ctx.name) { kinds = kinds.concat('name'); }
    var ex = ctx.exclude || [];
    return TARGETS.filter(function (t) {
      return ex.indexOf(t.id) < 0 && t.kinds.some(function (k) { return kinds.indexOf(k) >= 0; }) &&
        (!t.needsTable || ctx.table) && (!t.needsTab || ctx.tabId != null);
    }).map(function (t) { return { id: t.id, label: t.label, title: t.title }; });
  }
  // The JSON viewer validator's shared-link state ('jsv=' + base64url JSON, the SNEJsonSchemaUI.encodeState format) (pure).
  // payload {tmf: {id, pointer}} (a bundled TMF schema; the viewer loads the spec itself) or {text: a JSON Schema}; {payload} optional.
  function workbenchState(p) {
    var st = { v: 1, name: p.title || p.name || '', direction: p.direction || '' };
    if (p.tmf && p.tmf.id && p.tmf.pointer) { st.tmf = { id: String(p.tmf.id), pointer: String(p.tmf.pointer) }; } else { st.schema = String(p.text == null ? '' : p.text); }
    if (p.payload != null) { st.payload = typeof p.payload === 'string' ? p.payload : JSON.stringify(p.payload, null, 2); }
    var json = JSON.stringify(st), bin = unescape(encodeURIComponent(json));
    var b = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
    return 'jsv=' + b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function qs(params) {
    var out = [];
    Object.keys(params || {}).forEach(function (k) { var v = params[k]; if (v != null && v !== '') { out.push(k + '=' + encodeURIComponent(String(v))); } });
    return out.length ? '?' + out.join('&') : '';
  }
  // The page + query string a target opens (pure; used by send and the tests)
  function urlFor(id, p) {
    p = p || {};
    var tab = p.tabId != null ? p.tabId : '';
    switch (id) {
      case 'query-explain': return 'query-translator/index.html' + qs({ tab: tab, table: p.table, text: p.text, mode: 'explain' });
      case 'quick-analytics': return 'quick-analytics/index.html' + qs({ tab: tab, table: p.table, text: p.text });
      case 'code-search': return 'code-search/index.html' + qs({ tab: tab, q: p.name || p.text });
      case 'refactor': return 'refactor/index.html' + qs({ tab: tab, from: p.name || p.text });
      case 'api-reference': return 'api-reference/index.html' + qs({ tab: tab, q: p.name || p.text });
      case 'instance-debugger': return 'instance-debugger/index.html' + qs({ tab: tab, table: p.table, record: p.record, text: p.text });
      case 'openapi': return 'openapi-editor/index.html';
      case 'schema-workbench': return 'json-viewer/index.html#' + workbenchState(p);
      case 'api-tester-body': case 'api-tester-spec': case 'api-tester-request': return 'api-tester/index.html' + qs({ tab: tab });
      case 'integration-builder': return 'integration-builder/index.html' + qs({ tab: tab });
      default: return '';
    }
  }
  function plantumlSource(text) { var s = String(text || '').trim(); return /^@start/i.test(s) ? s : '@startuml\n' + s + '\n@enduml'; }

  // ── Browser part ──
  function ext(path) { return root.chrome && chrome.runtime && chrome.runtime.getURL ? chrome.runtime.getURL(path) : '../' + path; }
  function openTab(path) {
    var w = root.open(ext(path), '_blank');
    if (!w && root.chrome && chrome.tabs) { chrome.tabs.create({ url: ext(path) }); }
    return Promise.resolve(true);
  }
  function msg(m) {
    return new Promise(function (resolve, reject) {
      try { chrome.runtime.sendMessage(m, function (r) { var e = chrome.runtime.lastError; if (e || (r && r.error)) { reject(new Error((r && r.error) || e.message)); } else { resolve(r); } }); }
      catch (e) { reject(e); }
    });
  }
  // Same IndexedDB store / record shape as SNEFileTools.handoffPut, so every #handoff=<key> reader takes it
  function filePut(name, bytes, meta) {
    if (root.SNEFileTools && root.SNEFileTools.handoffPut) { return root.SNEFileTools.handoffPut(name, bytes, meta); }
    return new Promise(function (resolve, reject) {
      var r = indexedDB.open('sne-file-handoff', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('files'); };
      r.onerror = function () { reject(r.error); };
      r.onsuccess = function () {
        var d = r.result, key = 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        var t = d.transaction('files', 'readwrite');
        t.objectStore('files').put({ name: name, bytes: bytes, meta: meta || {}, at: Date.now() }, key);
        t.oncomplete = function () { d.close(); resolve(key); };
        t.onerror = function () { d.close(); reject(t.error); };
      };
    });
  }
  function toBytes(x) {
    if (x instanceof Uint8Array) { return Promise.resolve(x); }
    if (x instanceof ArrayBuffer) { return Promise.resolve(new Uint8Array(x)); }
    if (typeof Blob !== 'undefined' && x instanceof Blob) { return x.arrayBuffer().then(function (b) { return new Uint8Array(b); }); }
    if (/^data:[^,]*;base64,/.test(String(x))) { return fetch(String(x)).then(function (r) { return r.arrayBuffer(); }).then(function (b) { return new Uint8Array(b); }); }   // data: URLs stay local
    return Promise.resolve(new TextEncoder().encode(String(x == null ? '' : x)));
  }
  // files: [{name, data: Uint8Array|ArrayBuffer|Blob|data URL|text, mime}] → one tab reading #handoff=k1,k2…
  function openFiles(page, files, meta) {
    var path = FILE_PAGES[page];
    if (!path) { return Promise.reject(new Error('Unknown page')); }
    // Open the tab inside the click (popup blockers), then point it at the hand-off
    var w = root.open('about:blank', '_blank');
    return Promise.all((files || []).map(function (f) {
      return toBytes(f.data).then(function (bytes) { return filePut(f.name || 'file', bytes, Object.assign({ mime: f.mime || '' }, meta || {})); });
    })).then(function (keys) {
      var url = ext(path + ((meta && meta.compare) ? '#compare&handoff=' : '#handoff=') + keys.join(','));
      if (w) { w.location.href = url; } else if (root.chrome && chrome.tabs && chrome.tabs.create) { chrome.tabs.create({ url: url }); } else { root.open(url, '_blank'); }
    }, function (e) { if (w) { w.close(); } throw e; });
  }
  function openFile(page, name, data, meta) { return openFiles(page, [{ name: name, data: data, mime: meta && meta.mime }], meta); }
  // Receiving side: the files of #handoff=… (removed from the store and from the address bar) → [{name, bytes, mime, file}]
  function take(hash) {
    var keys = hashKeys(hash == null ? location.hash : hash);
    if (!keys.length) { return Promise.resolve([]); }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
    return Promise.all(keys.map(fileTake)).then(function (list) {
      return list.filter(Boolean).map(function (h) {
        var mime = (h.meta && h.meta.mime) || '';
        return { name: h.name, bytes: h.bytes, mime: mime, meta: h.meta || {}, file: typeof File === 'function' ? new File([h.bytes], h.name || 'file', { type: mime }) : null };
      });
    });
  }
  function fileTake(key) {
    if (root.SNEFileTools && root.SNEFileTools.handoffTake) { return root.SNEFileTools.handoffTake(key); }
    return new Promise(function (resolve) {
      var r = indexedDB.open('sne-file-handoff', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('files'); };
      r.onerror = function () { resolve(null); };
      r.onsuccess = function () {
        var d = r.result, t = d.transaction('files', 'readwrite'), s = t.objectStore('files'), g = s.get(key), val = null;
        g.onsuccess = function () { val = g.result || null; s.delete(key); };
        t.oncomplete = function () {
          d.close();
          resolve(val && Date.now() - val.at < 3600000 ? { name: val.name, bytes: val.bytes instanceof Uint8Array ? val.bytes : new Uint8Array(val.bytes), meta: val.meta || {} } : null);
        };
        t.onerror = function () { d.close(); resolve(null); };
      };
    });
  }
  function openJson(text, name) { return openFile('json-viewer', name || 'data.json', text); }
  function compareJson(a, b, labels) {
    return openFile('json-viewer', 'compare.json', JSON.stringify({ a: String(a || ''), b: String(b || ''), labels: labels || null }), { compare: true });
  }
  function bgScript(script, tabId) { return msg({ type: 'SNE_BGSCRIPT_OPEN', script: String(script || ''), tabId: tabId != null ? tabId : undefined }); }
  function lsHandoff(key, value) { try { localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value)); return true; } catch (e) { return false; } }

  function send(id, p) {
    p = p || {};
    var text = String(p.text == null ? '' : p.text);
    switch (id) {
      case 'json-viewer': return openJson(text, p.name);
      case 'sheets':
        if (p.files || p.bytes != null) { return openFiles('sheets', p.files || [{ name: p.name || 'data.xlsx', data: p.bytes, mime: p.mime }]); }
        return openFile('sheets', p.name || (kindOf(text) === 'csv' ? 'data.csv' : 'data.json'), text, { mime: kindOf(text) === 'csv' ? 'text/csv' : 'application/json' });
      case 'docs': {
        if (p.files || p.bytes != null) { return openFiles('docs', p.files || [{ name: p.name || 'document.docx', data: p.bytes, mime: p.mime }]); }
        var dk = kindOf(text, p.name), dn = p.name && /\.(md|markdown|html?|txt)$/i.test(p.name) ? p.name : (p.title || 'document').replace(/[\\/:*?"<>|]+/g, ' ') + (dk === 'html' ? '.html' : dk === 'markdown' || dk === 'text' ? '.md' : '.txt');
        return openFile('docs', dn, text, { mime: dk === 'html' ? 'text/html' : 'text/markdown' });
      }
      case 'chart-studio': return openFile('chart-studio', p.name || (kindOf(text) === 'csv' ? 'data.csv' : 'data.json'), text, { mime: kindOf(text) === 'csv' ? 'text/csv' : 'application/json' });
      case 'mindmap': {
        if (p.files || p.bytes != null) { return openFiles('mindmap', p.files || [{ name: p.name || 'map.mm', data: p.bytes, mime: p.mime }]); }
        var mk = kindOf(text, p.name);
        return openFile('mindmap', p.name || (mk === 'markdown' || mk === 'text' ? 'outline.md' : /^\s*</.test(text) ? 'map.mm' : 'map.sne-mindmap.json'), text, { mime: 'text/plain' });
      }
      case 'graphql-explorer': return openFile('graphql-explorer', p.name && /\.(graphql|gql)$/i.test(p.name) ? p.name : 'query.graphql', text, { mime: 'application/graphql' });
      case 'har-tools': return openFile('har-tools', p.name || 'capture.har', text, { mime: 'application/json' });
      case 'mermaid-editor': return openFile('mermaid-editor', p.name && /\.(mmd|mermaid|md)$/i.test(p.name) ? p.name : 'diagram.mmd', text, { mime: 'text/plain' });
      case 'drawio': return openFile('drawio', p.name || (kindOf(text, p.name) === 'drawio' ? 'diagram.drawio' : kindOf(text, p.name) === 'dot' ? 'graph.dot' : 'diagram.puml'), text, { mime: 'text/plain' });
      case 'xml-preview': return openFile('xml-preview', p.name || (kindOf(text) === 'xml' ? 'file.xml' : kindOf(text) === 'csv' ? 'file.csv' : 'file.txt'), text);
      case 'graphviz': return msg({ type: 'SNE_GRAPHVIZ_SHOW', dot: text, title: p.title || p.name || 'Graph', source: p.source || 'handoff' });
      case 'plantuml': return msg({ type: 'SNE_PLANTUML_SHOW', views: [{ label: p.title || p.name || 'Diagram', uml: plantumlSource(text) }], title: p.title || p.name || 'Diagram' });
      case 'bgscript': return bgScript(text, p.tabId);
      case 'openapi': lsHandoff('openapi-editor-spec', text); return openTab(urlFor(id, p));
      case 'api-tester-spec': lsHandoff('sne-api-tester-handoff', { kind: 'openapi', spec: text, name: p.title || '', at: Date.now() }); return openTab(urlFor(id, p));
      case 'api-tester-request': {
        var request;
        try {
          request = JSON.parse(text);
          var requestUrl = new URL(request.url);
          if (!/^https?:$/.test(requestUrl.protocol) || requestUrl.username || requestUrl.password || !/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(request.method)) { throw new Error('Invalid request'); }
        } catch (error) { return Promise.reject(new Error('A valid HTTP request draft is required.')); }
        lsHandoff('sne-api-tester-handoff', { kind: 'request', request: request, at: Date.now() });
        return openTab(urlFor(id, p));
      }
      case 'api-tester-body':
        lsHandoff('sne-api-tester-handoff', { kind: 'request', at: Date.now(), request: { name: p.title || 'From ' + (p.source || 'another tool'), method: 'POST',
          url: p.url || '{{instance}}/api/now/table/' + (p.table || 'incident'), body: { mode: 'json', raw: text, form: [] } } });
        return openTab(urlFor(id, p));
      case 'integration-builder': lsHandoff('sne-integration-handoff', { spec: text, from: p.source || 'handoff', section: 'rest', at: Date.now() }); return openTab(urlFor(id, p));
      case 'sn-list': return msg({ type: 'SNE_HANDOFF_OPEN_LIST', tabId: p.tabId, table: p.table, query: text });
      case 'presenter': case 'video-editor': case 'epub-reader': case 'pdf-tools': case 'zip-viewer': case 'image-diff': case 'image-studio':
        return openFiles(id, p.files || [{ name: p.name || 'file', data: p.bytes != null ? p.bytes : p.text, mime: p.mime }]);
      default: { var u = urlFor(id, p); return u ? openTab(u) : Promise.reject(new Error('Unknown target ' + id)); }
    }
  }

  // ── "↗ Send to ▾" menu ──
  var CSS = '.sne-ho-menu{position:fixed;z-index:2147483600;min-width:230px;max-width:340px;padding:4px;border-radius:10px;background:#fff;border:1px solid #f9a8d4;' +
    'box-shadow:0 10px 30px rgba(157, 23, 77, .18);font:13px system-ui,-apple-system,Segoe UI,sans-serif;color:#1f2937}' +
    '.sne-ho-menu button{display:block;width:100%;text-align:left;padding:6px 10px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;cursor:pointer}' +
    '.sne-ho-menu button:hover,.sne-ho-menu button:focus{background:#fce7f3;outline:none}' +
    '.sne-ho-menu .sne-ho-h{padding:4px 10px 2px;font-size:11px;color:#9d174d;text-transform:uppercase;letter-spacing:.04em}' +
    '.sne-ho-menu .sne-ho-none{padding:6px 10px;color:#6b7280}';
  function css() { if (document.querySelector('style[data-sne-ho]')) { return; } var s = document.createElement('style'); s.setAttribute('data-sne-ho', ''); s.textContent = CSS; document.head.appendChild(s); }
  var openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.remove(); openMenu = null; document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onKey, true); } }
  // A press on the menu's own button is left to its click (which toggles), not treated as "outside"
  function outside(e) { if (openMenu && !openMenu.contains(e.target) && !(openMenu._anchor && openMenu._anchor.contains(e.target))) { closeMenu(); } }
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }
  function showMenu(anchor, p, opts) {
    closeMenu(); css();
    var f0 = p.files && p.files[0];
    var kind = p.kind || (f0 ? fileKind(f0.name, f0.mime) : p.bytes != null ? fileKind(p.name, p.mime) : '') || kindOf(p.text, p.name);
    var list = targets(p.kinds || kind, { table: p.table, tabId: p.tabId, name: p.identifier, exclude: (opts && opts.exclude) || [] });
    var m = document.createElement('div'); m.className = 'sne-ho-menu'; m.setAttribute('role', 'menu');
    var h = document.createElement('div'); h.className = 'sne-ho-h'; h.textContent = 'Send ' + (p.what || kind) + ' to'; m.appendChild(h);
    if (!list.length) { var n = document.createElement('div'); n.className = 'sne-ho-none'; n.textContent = 'No other tool takes this.'; m.appendChild(n); }
    list.forEach(function (t) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = t.label; b.title = t.title; b.setAttribute('role', 'menuitem');
      b.addEventListener('click', function () {
        closeMenu();
        var pl = Object.assign({}, p);
        if ((t.id === 'code-search' || t.id === 'refactor' || t.id === 'api-reference') && p.identifier) { pl.name = p.identifier; }
        send(t.id, pl).then(function () { if (opts && opts.onSent) { opts.onSent(t); } }, function (e) {
          if (opts && opts.onError) { opts.onError(e, t); } else { root.alert('Could not open ' + t.label + ': ' + (e && e.message)); }
        });
      });
      m.appendChild(b);
    });
    document.body.appendChild(m);
    var r = anchor.getBoundingClientRect(), mw = m.offsetWidth, mh = m.offsetHeight;
    m.style.left = Math.max(4, Math.min(r.left, innerWidth - mw - 4)) + 'px';
    m.style.top = (r.bottom + mh + 4 > innerHeight ? Math.max(4, r.top - mh - 4) : r.bottom + 4) + 'px';
    openMenu = m; m._anchor = anchor;
    setTimeout(function () { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', onKey, true); var f = m.querySelector('button'); if (f) { f.focus(); } }, 0);
  }
  function menu(payloadFn, opts) {
    opts = opts || {};
    var b = document.createElement('button'); b.type = 'button';
    b.className = opts.className || 'at-mini'; b.textContent = opts.label || '↗ Send to ▾';
    b.title = opts.title || 'Open this in another tool of the extension';
    b.setAttribute('data-sne-handoff', '');
    // opts.icon: show only an icon (shared/sne-icons.js); the label stays as tooltip + aria-label
    if (opts.icon && root.SNEIcons) { root.SNEIcons.iconButton(b, opts.icon, opts.iconLabel || String(opts.label || 'Send to').replace(/[↗▾]/g, '').trim(), { title: b.title }); }
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (openMenu && openMenu.isConnected && openMenu._anchor === b) { closeMenu(); return; }
      // payloadFn may return a Promise (e.g. a file that must be decoded first)
      Promise.resolve(payloadFn()).then(function (p) {
        if (!p || (p.text == null && !p.identifier && !p.files && p.bytes == null)) { return; }
        showMenu(b, p, opts);
      }, function (e) { root.alert('Could not read it: ' + (e && e.message)); });
    });
    return b;
  }

  var api = { kindOf: kindOf, fileKind: fileKind, hashKeys: hashKeys, take: take, openFiles: openFiles, targets: targets, urlFor: urlFor, workbenchState: workbenchState, plantumlSource: plantumlSource, TARGETS: TARGETS,
    send: send, menu: menu, showMenu: showMenu, openJson: openJson, compareJson: compareJson, openFile: openFile, bgScript: bgScript };
  root.SNEHandoff = api;
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof self !== 'undefined' ? self : this);
