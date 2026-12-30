/**
 * 🏛 Memory palace — AI helpers (pure: no DOM, no network, no chrome.*). Classic script (self.SNEPalaceAI), also module.exports.
 * The page asks the AI through SNEAI.run (Leak Guard applies there); this file only builds the inputs the tasks of
 * background/tasks/memory-palace-tasks.js expect and reads the answers back, so every AI result is checked locally:
 *   buildInput / extractInput / stationsInput / imagesInput / askInput   the text of each task
 *   parseBuild / parseExtract / parseStations / parseImages              tolerant readers (``` fences, prose around the JSON, trailing commas,
 *                                                                        answers cut off at the token limit); unknown fields and refs are dropped,
 *                                                                        nothing is invented and no text is cut
 *   applyImages / applyStations                                          pure edits of a palace (the page previews them first and takes a version)
 *   splitSource / mergeExtracts / missingItems / selectItems / batches   planning helpers for long sources and big palaces
 * Items of an existing palace are named I1, I2 … in route order and stations S1, S2 …; the maps returned with every input turn the
 * refs in an answer back into ids. Time is never read here: callers pass `now` where it is needed.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceAI = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function loadModule(name, file) {
    var g = typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (g && g[name]) { return g[name]; }
    if (typeof require === 'function') { try { return require(file); } catch (e) { return null; } }
    return null;
  }
  function core() { var c = loadModule('SNEPalace', './memory-palace-core.js'); if (!c) { throw new Error('memory-palace-core.js is not loaded'); } return c; }
  function learn() { return loadModule('SNEPalaceLearn', './memory-palace-learn.js'); }
  function coach() { return loadModule('SNEPalaceCoach', './memory-palace-coach.js'); }

  var TASKS = { build: 'palace-build', extract: 'palace-extract', stations: 'palace-stations', images: 'palace-images', ask: 'palace-ask', sketch: 'palace-sketch' };
  var STYLES = [
    { id: 'vivid', label: 'Vivid and strange', hint: 'Action, exaggeration and a strong feeling. The best default.', text: 'vivid, strange and full of action' },
    { id: 'funny', label: 'Funny', hint: 'Silly and surprising: you will smile, and smiles stick.', text: 'silly, funny and surprising' },
    { id: 'gross', label: 'Gross and shocking', hint: 'Strong feelings are remembered. Still safe for work.', text: 'gross, shocking and exaggerated (safe for work)' },
    { id: 'cinematic', label: 'Action movie', hint: 'Big cinematic scenes with a lot going on.', text: 'a big cinematic action scene' },
    { id: 'gentle', label: 'Gentle', hint: 'Unusual but warm: no violence and no disgust.', text: 'unusual but gentle, with warm humour and no violence or disgust' },
    { id: 'custom', label: 'My own words', hint: 'Describe the style yourself.', text: '' }
  ];
  var QUICK_ITEMS = 24;      // palace-build writes the whole palace in one answer: keep it small enough to fit
  var IMAGE_BATCH = 12;      // pictures written per palace-images call
  var SOURCE_CHARS = 12000;  // characters of a source per palace-extract call
  var MAX_EXTRACT = 600;     // items kept from one extract answer or one merged extract

  // ── small helpers ───────────────────────────────────────────────────────────────────────────────
  function str(v) { return typeof v === 'string' ? v : (typeof v === 'number' || typeof v === 'boolean') ? String(v) : ''; }
  function trim(v) { return str(v).trim(); }
  function flat(v) { return str(v).replace(/\s*\n\s*/g, ' ').trim(); }
  function has(list, v) { return list.indexOf(v) >= 0; }
  function findBy(list, key, v) { for (var i = 0; i < list.length; i++) { if (list[i][key] === v) { return list[i]; } } return null; }
  function clampInt(v, lo, hi, def) {
    var n = Math.round(Number(v));
    if (!isFinite(n)) { n = def; }
    return Math.min(hi, Math.max(lo, n));
  }
  function words(text) { var t = trim(text); return t ? t.split(/\s+/).length : 0; }

  /** The options every input builder reads, always valid. */
  function normOptions(o) {
    o = o && typeof o === 'object' ? o : {};
    var C = core();
    var style = findBy(STYLES, 'id', o.style) || STYLES[0];
    var text = style.id === 'custom' ? (flat(o.styleText) || STYLES[0].text) : style.text;
    return {
      method: has(C.METHODS.map(function (m) { return m.id; }), o.method) ? o.method : 'real',
      perStation: clampInt(o.perStation, 1, 3, 2),
      stations: o.stations === 'auto' || o.stations == null || o.stations === '' ? 0 : clampInt(o.stations, 1, 150, 0),
      style: style.id, styleText: text,
      language: flat(o.language), interests: flat(o.interests),
      alternatives: clampInt(o.alternatives, 1, 3, 1)
    };
  }
  function methodText(id) {
    var m = core().methodOf(id);
    var how = { real: 'a place the person knows well', route: 'a route the person walks, landmark by landmark', body: 'the person\'s own body from head to toe', imaginary: 'an imagined place (a castle, a ship, a garden)', peg: 'number pegs 1 to 10', blank: 'whatever fits' };
    return id + ' (' + (how[id] || m.label) + ')';
  }
  /** "kind | text | detail" lines (the items the person already has). */
  function itemLines(items) {
    return (items || []).map(function (it) {
      var t = flat(it && it.text), d = flat(it && it.detail);
      return t || d ? (flat(it.kind) || 'point') + ' | ' + (t || d) + (t && d ? ' | ' + d : '') : '';
    }).filter(Boolean);
  }
  /** "Zone: Hall" / "- Front door — a red door": the grammar core.parseRouteLines reads back. */
  function routeText(zones) {
    var out = [];
    (zones || []).forEach(function (z) {
      var sts = z && z.stations ? z.stations : [];
      if (!sts.length) { return; }
      out.push('Zone: ' + (flat(z.name) || 'Zone'));
      sts.forEach(function (s) {
        var d = flat(s.description);
        out.push('- ' + (flat(s.name) || 'Station') + (d ? ' — ' + d : ''));
      });
    });
    return out.join('\n');
  }
  function optionBlock(opt, extra) {
    var L = ['OPTIONS:'];
    (extra || []).forEach(function (l) { if (l) { L.push(l); } });
    return L;
  }

  // ── numbering: refs the answers use ─────────────────────────────────────────────────────────────
  /** Every item with its ref I<n> (route order across the whole palace) and its station's ref S<n>. → {items, itemMap, stationMap} */
  function refs(p) {
    var C = core(), items = [], itemMap = {}, stationMap = {}, n = 0;
    C.route(p).forEach(function (r) {
      var sref = 'S' + r.index;
      stationMap[sref] = r.station.id;
      r.station.items.forEach(function (it, k) {
        n++;
        var ref = 'I' + n;
        itemMap[ref] = it.id;
        items.push({ ref: ref, n: n, item: it, station: r.station, zone: r.zone, index: r.index, itemIndex: k, stationRef: sref });
      });
    });
    return { items: items, itemMap: itemMap, stationMap: stationMap };
  }
  /** The items to write pictures for. which: 'empty' (no picture), 'weak' (coach score below weakBelow or no picture), 'all', or {ids:[…]}. */
  function selectItems(p, which, o) {
    o = o || {};
    var weakBelow = typeof o.weakBelow === 'number' ? o.weakBelow : 55, Co = coach();
    return refs(p).items.filter(function (e) {
      if (!trim(e.item.text) && !trim(e.item.detail)) { return false; }
      if (which && typeof which === 'object' && Array.isArray(which.ids)) { return has(which.ids, e.item.id); }
      if (which === 'all') { return true; }
      var has0 = !!trim(e.item.image);
      if (which === 'empty') { return !has0; }
      if (which === 'weak') { return !has0 || (Co ? Co.checkItem(e.item, e.station).score < weakBelow : false); }
      return false;
    });
  }
  function batches(list, size) {
    var n = Number(size) > 0 ? clampInt(size, 1, 100, IMAGE_BATCH) : IMAGE_BATCH, out = [];
    for (var i = 0; i < (list || []).length; i += n) { out.push(list.slice(i, i + n)); }
    return out;
  }
  function pegsFor(item) {
    var Lm = learn();
    if (!Lm || (item.kind !== 'number' && item.kind !== 'date')) { return ''; }
    var digits = str(item.text).replace(/[^0-9]/g, '');
    if (!digits || digits.length > 12) { return ''; }
    return Lm.majorPegs(digits).map(function (g) { return g.digits + ' = ' + g.word; }).join(', ');
  }

  // ── inputs ──────────────────────────────────────────────────────────────────────────────────────
  /** palace-build: the whole palace in one answer (a topic, or a short text, or the person's own items / place). */
  function buildInput(o) {
    o = o || {};
    var opt = normOptions(o), src = trim(o.source), items = itemLines(o.items), place = trim(o.place), existing = routeText(o.zones);
    var L = ['TOPIC: ' + (trim(o.topic) || (src ? 'the SOURCE below' : 'not given: choose a sensible, well-known topic'))];
    if (src) { L.push('', 'SOURCE:', src); }
    if (items.length) { L.push('', 'ITEMS (already chosen; keep their order and their wording):', items.join('\n')); }
    if (place) { L.push('', 'PLACE (the person describes it):', place); }
    if (existing) { L.push('', 'EXISTING STATIONS (keep them exactly, in this order):', existing); }
    L.push('', 'OPTIONS:',
      'method: ' + methodText(opt.method),
      'items per station: at most ' + opt.perStation,
      'stations: ' + (opt.stations ? 'about ' + opt.stations : 'as many as needed'),
      'picture style: ' + opt.styleText,
      'language: ' + (opt.language || 'the language of the SOURCE, or English when there is none'));
    if (opt.interests) { L.push('the person likes (use these as the cast of the pictures): ' + opt.interests); }
    return L.join('\n') + '\n';
  }
  /** palace-extract: the facts worth memorising from a text. o.part / o.parts when a long text is sent in pieces. */
  function extractInput(o) {
    o = o || {};
    var opt = normOptions(o), L = ['SOURCE:', trim(o.source), '', 'OPTIONS:'];
    L.push('max items: ' + (o.maxItems ? 'at most ' + clampInt(o.maxItems, 1, MAX_EXTRACT, 40) : 'as many as the purpose needs'));
    if (trim(o.purpose)) { L.push('purpose: ' + flat(o.purpose)); }
    L.push('language: ' + (opt.language || 'the language of the SOURCE'));
    if (clampInt(o.parts, 1, 1000, 1) > 1) {
      L.push('part: ' + clampInt(o.part, 1, 1000, 1) + ' of ' + clampInt(o.parts, 1, 1000, 1) + ' of a longer text, in order: take only what is in THIS part and do not repeat what an earlier part holds');
    }
    return L.join('\n') + '\n';
  }
  /** palace-stations: design (or complete) the route in a place. */
  function stationsInput(o) {
    o = o || {};
    var opt = normOptions(o), existing = routeText(o.zones), count = clampInt(o.itemCount, 0, 100000, 0);
    var wanted = opt.stations || (count ? Math.max(5, Math.ceil(count / opt.perStation)) : 0);
    var L = ['PLACE:', trim(o.place) || 'not described: design an imagined place that fits the method'];
    if (existing) { L.push('', 'EXISTING STATIONS (keep them exactly, in this order):', existing); }
    L.push('', 'OPTIONS:', 'method: ' + methodText(opt.method),
      'stations wanted: ' + (wanted ? 'about ' + wanted : 'as many as the place offers (5 to 10 per zone)'),
      'language: ' + (opt.language || 'English'));
    if (count) { L.push('the person will place about ' + count + ' items, ' + (opt.perStation === 1 ? 'one per station' : 'at most ' + opt.perStation + ' per station')); }
    return L.join('\n') + '\n';
  }
  /** palace-images: pictures for the chosen items. entries = selectItems(...) (or omitted: the items without a picture). → {text, map, count, refs} */
  function imagesInput(p, o) {
    o = o || {};
    var opt = normOptions(o), Co = coach();
    var entries = o.entries || selectItems(p, o.which || 'empty', o);
    var L = ['STYLE: ' + opt.styleText, 'ALTERNATIVES: ' + opt.alternatives, 'LANGUAGE: ' + (opt.language || 'the language of the items')];
    if (trim(o.instruction)) { L.push('INSTRUCTION: ' + flat(o.instruction)); }
    if (opt.interests) { L.push('THE PERSON LIKES (use as the cast): ' + opt.interests); }
    L.push('ITEMS:');
    var map = {}, used = [];
    entries.forEach(function (e) {
      map[e.ref] = e.item.id;
      used.push(e.ref);
      var parts = ['[' + e.ref + '] (' + e.item.kind + ') ' + (flat(e.item.text) || flat(e.item.detail)) + (flat(e.item.text) && flat(e.item.detail) ? ' — ' + flat(e.item.detail) : '')];
      var d = flat(e.station.description);
      parts.push('station ' + e.stationRef + ' ' + (flat(e.station.name) || 'Station') + (d ? ': ' + d : ''));
      var pegs = pegsFor(e.item);
      if (pegs) { parts.push('number pegs: ' + pegs); }
      if (trim(e.item.image)) {
        parts.push('current picture: ' + flat(e.item.image));
        var chk = Co ? Co.checkItem(e.item, e.station) : null;
        if (chk && chk.tips.length) { parts.push('coach: ' + chk.tips.slice(0, 2).join(' ')); }
      }
      L.push(parts.join(' | '));
    });
    return { text: L.join('\n') + '\n', map: map, count: used.length, refs: used };
  }
  /** palace-ask: the palace, its progress and the coach notes, then the question. o.now (ms) adds the progress. → {text, itemMap, stationMap} */
  function askInput(p, o) {
    o = o || {};
    var C = core(), R = refs(p), Lm = learn(), Co = coach();
    var rt = C.route(p), L = [];
    L.push('PALACE: ' + (flat(p.title) || 'Untitled') + ' — ' + C.methodOf(p.method).label + (trim(p.topic) ? ' — topic: ' + flat(p.topic) : ''));
    L.push('ROUTE:');
    var byStation = {};
    R.items.forEach(function (e) { (byStation[e.station.id] = byStation[e.station.id] || []).push(e); });
    rt.forEach(function (r) {
      var d = flat(r.station.description), lead = flat(r.station.leadIn);
      L.push('[S' + r.index + '] ' + (flat(r.zone.name) || 'Zone') + ' / ' + (flat(r.station.name) || 'Station') + (d ? ': ' + d : '') + (lead ? ' (path: ' + lead + ')' : ''));
      (byStation[r.station.id] || []).forEach(function (e) {
        var t = flat(e.item.text), dt = flat(e.item.detail), im = flat(e.item.image);
        L.push('  [' + e.ref + '] (' + e.item.kind + ') ' + t + (dt ? ' — ' + dt : '') + (im ? ' || picture: ' + im : ' || no picture yet'));
      });
    });
    if (typeof o.now === 'number' && Lm) {
      var c = Lm.counts(p, o.now), m = Lm.mastery(p, o.now), sk = Lm.streak(p.stats, o.now);
      L.push('PROGRESS: ' + c.total + ' stations with items: ' + c.new + ' new, ' + c.due + ' due, ' + c.learning + ' learning, ' + c.young + ' young, ' + c.mature + ' mature; ' +
        'mastery ' + m.palace + '%; streak ' + sk.current + ' day' + (sk.current === 1 ? '' : 's') + '; walks ' + (p.stats && p.stats.walks || 0));
      var weak = rt.filter(function (r) { return r.station.srs && r.station.srs.lapses >= 2; });
      if (weak.length) { L.push('WEAK STATIONS: ' + weak.map(function (r) { return '[S' + r.index + '] ' + r.station.srs.lapses + ' lapses'; }).join('; ')); }
    }
    if (Co) {
      var h = Co.healthScore(p, typeof o.now === 'number' ? o.now : null), res = Co.checkPalace(p);
      L.push('COACH: health ' + h.score + ' (' + h.label + ')' + (res.issues.length ? '; open issues: ' + res.issues.slice(0, 12).map(function (i) { return flat(i.text); }).join(' / ') : '; no open issues'));
    }
    L.push('', 'QUESTION: ' + (trim(o.question) || 'Review my palace and tell me the three most useful things to improve.'));
    return { text: L.join('\n') + '\n', itemMap: R.itemMap, stationMap: R.stationMap };
  }
  var SKETCH_STYLES = [
    { id: 'flat', label: 'Flat colour', text: 'a flat, bold colour drawing: a few big filled shapes, no gradients, thick clean outlines' },
    { id: 'line', label: 'Line drawing', text: 'a single-colour line drawing: bold strokes, no fills except white' },
    { id: 'doodle', label: 'Doodle', text: 'a quick, playful doodle: wobbly shapes, a little exaggeration, a limited palette' }
  ];
  /** palace-sketch: one small drawing for ONE item (its picture sentence is the scene). o: {style, color, instruction}. → {text, style} */
  function sketchInput(item, station, o) {
    o = o || {};
    item = item || {};
    station = station || {};
    var st = findBy(SKETCH_STYLES, 'id', o.style) || SKETCH_STYLES[0];
    var cue = flat(item.text) || flat(item.detail);
    var L = ['ITEM: ' + (cue || 'not given') + (flat(item.text) && flat(item.detail) ? ' \u2014 ' + flat(item.detail) : '')];
    L.push('KIND: ' + (trim(item.kind) || 'point'));
    if (flat(item.image)) { L.push('SCENE (the picture the person imagines): ' + flat(item.image)); }
    if (flat(station.name) || flat(station.description)) { L.push('STATION: ' + (flat(station.name) || 'Station') + (flat(station.description) ? ': ' + flat(station.description) : '')); }
    L.push('STYLE: ' + st.text);
    var COLORS = core().COLORS;
    if (has(COLORS, o.color)) { L.push('MAIN COLOUR: ' + o.color + ' (' + core().COLOR_HEX[o.color] + ')'); }
    if (trim(o.instruction)) { L.push('INSTRUCTION: ' + flat(o.instruction)); }
    return { text: L.join('\n') + '\n', style: st.id };
  }

  // ── tolerant JSON ───────────────────────────────────────────────────────────────────────────────
  function scanFrom(s, start) {
    var stack = [], inStr = false, esc = false, cut = null;
    for (var i = start; i < s.length; i++) {
      var c = s.charAt(i);
      if (inStr) { if (esc) { esc = false; } else if (c === '\\') { esc = true; } else if (c === '"') { inStr = false; } continue; }
      if (c === '"') { inStr = true; continue; }
      if (c === '{' || c === '[') { stack.push(c); continue; }
      if (c === '}' || c === ']') {
        stack.pop();
        if (!stack.length) { return { complete: true, end: i + 1 }; }
        cut = { at: i + 1, stack: stack.slice() };
      }
    }
    if (!cut) { return { complete: false, salvage: '' }; }
    var closers = cut.stack.slice().reverse().map(function (b) { return b === '{' ? '}' : ']'; }).join('');
    return { complete: false, salvage: s.slice(start, cut.at) + closers };
  }
  function stripTrailingCommas(s) {
    var out = '', inStr = false, esc = false;
    for (var i = 0; i < s.length; i++) {
      var c = s.charAt(i);
      if (inStr) { out += c; if (esc) { esc = false; } else if (c === '\\') { esc = true; } else if (c === '"') { inStr = false; } continue; }
      if (c === '"') { inStr = true; out += c; continue; }
      if (c === ',') {
        var j = i + 1;
        while (j < s.length && /\s/.test(s.charAt(j))) { j++; }
        if (s.charAt(j) === '}' || s.charAt(j) === ']') { continue; }
      }
      out += c;
    }
    return out;
  }
  function parseAt(s, start) {
    var scan = scanFrom(s, start);
    var text = scan.complete ? s.slice(start, scan.end) : scan.salvage;
    if (!text) { return null; }
    try { return { value: JSON.parse(text), repaired: false, truncated: !scan.complete }; } catch (e) { /* repaired below */ }
    try { return { value: JSON.parse(stripTrailingCommas(text)), repaired: true, truncated: !scan.complete }; } catch (e2) { return null; }
  }
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  /** An object or a list of objects is what every task answers with; a lone "[3]" in the prose around it is not. */
  function rankOf(v) {
    if (Array.isArray(v)) { return v.some(isObj) ? 3 : (v.length >= 2 ? 2 : 1); }
    return isObj(v) ? 3 : 1;
  }
  function tryParse(s) {
    var starts = [], re = /[{[]/g, m;
    while (starts.length < 10 && (m = re.exec(s))) { starts.push(m.index); } // cap-ok: how many bracket starts are tried (a guard against prose full of braces)
    var best = null, bestRank = 0;
    for (var i = 0; i < starts.length; i++) {
      var r = parseAt(s, starts[i]);
      if (!r) { continue; }
      var rk = rankOf(r.value);
      if (rk > bestRank) { best = r; bestRank = rk; }
      if (rk === 3) { break; }
    }
    return best;
  }
  /** The JSON in an AI answer: a ```json fence, prose around it, trailing commas, or an answer cut off at the token limit
   *  (cut after the last complete value, brackets closed). → {value, repaired, truncated} or null. */
  function parseLoose(input) {
    if (input && typeof input === 'object') { return { value: input, repaired: false, truncated: false }; }
    var s = String(input == null ? '' : input).replace(/^\uFEFF/, '');
    var found = [], m, fence = /```[A-Za-z]*[ \t]*\r?\n?([\s\S]*?)```/g;
    while ((m = fence.exec(s))) { found.push(m[1]); }
    var open = /```[A-Za-z]*[ \t]*\r?\n?([\s\S]*)$/.exec(s);
    if (open && !has(found, open[1])) { found.push(open[1]); }
    found.push(s);
    for (var i = 0; i < found.length; i++) {
      var r = tryParse(found[i]);
      if (r) { return r; }
    }
    return null;
  }

  // ── cleaning what the AI sent ───────────────────────────────────────────────────────────────────
  var KIND_ALIASES = { fact: 'point', concept: 'point', idea: 'point', key: 'point', keypoint: 'point', step: 'list', 'list item': 'list', item: 'list', vocabulary: 'word', vocab: 'word', term: 'word', person: 'name', place: 'name', face: 'name', year: 'date', digit: 'number', digits: 'number', numeric: 'number', formula: 'definition', meaning: 'definition' };
  function pick(o, keys) {
    for (var i = 0; i < keys.length; i++) { var v = o[keys[i]]; if (v != null && str(v) !== '') { return str(v); } }
    return '';
  }
  function kindOf(v, text) {
    var k = trim(v).toLowerCase(), C = core();
    if (has(C.KINDS.map(function (x) { return x.id; }), k)) { return k; }
    if (KIND_ALIASES[k]) { return KIND_ALIASES[k]; }
    var Co = coach();
    return Co ? Co.suggestKind(text) : 'point';
  }
  function cleanItem(raw) {
    if (typeof raw === 'string' || typeof raw === 'number') { raw = { text: String(raw) }; }
    if (!raw || typeof raw !== 'object') { return null; }
    var text = trim(pick(raw, ['text', 'cue', 'item', 'name', 'fact', 'term', 'front']));
    var detail = trim(pick(raw, ['detail', 'answer', 'meaning', 'definition', 'description', 'back']));
    var image = trim(pick(raw, ['image', 'picture', 'story', 'mnemonic', 'scene']));
    if (!text && !detail && !image) { return null; }
    return { kind: kindOf(raw.kind || raw.type, text || detail), text: text, detail: detail, image: image };
  }
  function cleanStation(raw) {
    if (typeof raw === 'string') { raw = { name: raw }; }
    if (!raw || typeof raw !== 'object') { return null; }
    var st = { name: flat(pick(raw, ['name', 'title', 'locus', 'location', 'spot', 'place'])), description: trim(pick(raw, ['description', 'features', 'about', 'look'])), leadIn: flat(pick(raw, ['leadIn', 'lead_in', 'leadin', 'path', 'from'])), items: [] };
    var list = Array.isArray(raw.items) ? raw.items : (Array.isArray(raw.memories) ? raw.memories : (raw.item ? [raw.item] : []));
    list.forEach(function (it) { var c = cleanItem(it); if (c) { st.items.push(c); } });
    return st.name || st.description || st.items.length ? st : null;
  }
  function cleanZones(arr) {
    var zones = [], loose = [];
    (Array.isArray(arr) ? arr : []).forEach(function (z) {
      if (!z || typeof z !== 'object') { return; }
      var list = Array.isArray(z.stations) ? z.stations : (Array.isArray(z.loci) ? z.loci : (Array.isArray(z.spots) ? z.spots : null));
      if (list) {
        var zone = { name: flat(pick(z, ['name', 'title', 'room', 'zone'])), color: trim(z.color), stations: [] };
        list.forEach(function (s) { var cs = cleanStation(s); if (cs) { zone.stations.push(cs); } });
        zones.push(zone);
      } else {
        var cs2 = cleanStation(z);
        if (cs2) { loose.push(cs2); }
      }
    });
    if (loose.length) { zones.push({ name: 'Route', color: '', stations: loose }); }
    return zones;
  }
  function zonesOf(v) {
    if (Array.isArray(v)) { return v; }
    if (!v || typeof v !== 'object') { return null; }
    if (Array.isArray(v.zones)) { return v.zones; }
    if (Array.isArray(v.stations)) { return [{ name: 'Route', stations: v.stations }]; }
    if (Array.isArray(v.loci)) { return [{ name: 'Route', stations: v.loci }]; }
    return null;
  }
  function norm(s) {
    var Lm = learn(), t = flat(s);
    return Lm && Lm.normalizeAnswer ? Lm.normalizeAnswer(t) : t.toLowerCase().replace(/\s+/g, ' ');
  }
  function sameText(a, b) {
    var x = norm(a), y = norm(b);
    if (!x || !y) { return false; }
    if (x === y) { return true; }
    var short = x.length <= y.length ? x : y, long = x.length <= y.length ? y : x;
    if (short.length >= 8 && long.indexOf(short) >= 0) { return true; }
    var Lm = learn();
    return !!(Lm && Lm.similar && Lm.similar(x, y));
  }
  /** Which of the given items the palace does not hold (the AI may drop or reword one: the page places the rest itself). */
  function missingItems(given, palace) {
    var have = core().itemsFlat(palace).map(function (f) { return f.item; });
    return (given || []).filter(function (g) {
      var t = trim(g && g.text) || trim(g && g.detail);
      if (!t) { return false; }
      return !have.some(function (h) { return sameText(t, h.text) || sameText(t, h.detail); });
    });
  }

  // ── readers ─────────────────────────────────────────────────────────────────────────────────────
  /** palace-build → {palace, notes, missing [given items the answer left out], error}. o: {items, method, topic, title, perStation}. */
  function parseBuild(text, o) {
    o = o || {};
    var out = { palace: null, notes: [], missing: [], error: '' };
    var r = parseLoose(text);
    if (!r) { out.error = 'The answer was not a palace the page could read. Try again, or use the step-by-step build.'; return out; }
    var v = r.value;
    if (v && !Array.isArray(v) && v.palace && typeof v.palace === 'object') { v = v.palace; }
    var zones = cleanZones(zonesOf(v));
    if (!zones.some(function (z) { return z.stations.length; })) { out.error = 'The answer had no stations.'; return out; }
    if (r.truncated) { out.notes.push('The answer was cut off; everything that was complete is kept.'); }
    var C = core(), opt = normOptions(o);
    var methods = C.METHODS.map(function (m) { return m.id; });
    var seed = {
      title: flat(v && v.title) || flat(o.title) || flat(o.topic) || 'My memory palace',
      topic: trim(v && v.topic) || trim(o.topic), description: trim(v && v.description),
      method: o.method && has(methods, o.method) ? o.method : (v && has(methods, v.method) ? v.method : opt.method),
      zones: zones
    };
    var palace = C.fromSeed(seed);
    if (o.items && o.items.length) {
      out.missing = missingItems(o.items, palace);
      if (out.missing.length) { out.notes.push(out.missing.length + ' of your ' + o.items.length + ' items were not in the answer; they can be placed on the route afterwards.'); }
    }
    var many = C.route(palace).filter(function (x) { return x.station.items.length > opt.perStation; }).length;
    if (many) { out.notes.push(many + ' station' + (many === 1 ? ' holds' : 's hold') + ' more than ' + opt.perStation + ' items; fewer items per station are easier to recall.'); }
    out.palace = palace;
    return out;
  }
  /** palace-extract → {title, topic, items [{kind,text,detail,image}], skipped, notes, error}. */
  function parseExtract(text) {
    var out = { title: '', topic: '', items: [], skipped: '', notes: [], error: '' };
    var r = parseLoose(text);
    if (!r) {
      var lines = core().parseItemLines(String(text == null ? '' : text));
      if (lines.length >= 2) { out.items = lines.slice(0, MAX_EXTRACT); out.notes.push('The answer was a plain list; it was read line by line.'); return out; }
      out.error = 'The answer had no items the page could read.';
      return out;
    }
    var v = r.value, arr = Array.isArray(v) ? v : (v && (v.items || v.facts || v.points)) || [];
    var seen = {}, dupes = 0, long = 0, over = 0;
    (Array.isArray(arr) ? arr : []).forEach(function (raw) {
      var it = cleanItem(raw);
      if (!it) { return; }
      var key = norm(it.text) + '|' + norm(it.detail);
      if (seen[key]) { dupes++; return; }
      seen[key] = true;
      if (out.items.length >= MAX_EXTRACT) { over++; return; }
      if (words(it.text) > 12) { long++; }
      out.items.push(it);
    });
    if (v && !Array.isArray(v)) { out.title = flat(v.title); out.topic = trim(v.topic); out.skipped = trim(v.skipped); }
    if (r.truncated) { out.notes.push('The answer was cut off; everything that was complete is kept.'); }
    if (dupes) { out.notes.push(dupes + ' repeated item' + (dupes === 1 ? ' was' : 's were') + ' left out.'); }
    if (over) { out.notes.push(over + ' item(s) beyond the first ' + MAX_EXTRACT + ' were left out.'); }
    if (long) { out.notes.push(long + ' cue' + (long === 1 ? ' is' : 's are') + ' longer than 12 words; a short cue is easier to picture.'); }
    if (!out.items.length) { out.error = 'The answer had no items.'; }
    return out;
  }
  /** palace-stations → {zones [{name,color,stations:[{name,description,leadIn}]}], guessed, notes, error}. */
  function parseStations(text) {
    var out = { zones: [], guessed: 0, notes: [], error: '' };
    var r = parseLoose(text);
    if (!r) { out.error = 'The answer was not a route the page could read.'; return out; }
    var zones = cleanZones(zonesOf(r.value));
    zones.forEach(function (z) {
      z.stations = z.stations.map(function (s) { return { name: s.name, description: s.description, leadIn: s.leadIn }; });
    });
    zones = zones.filter(function (z) { return z.stations.length; });
    if (!zones.length) { out.error = 'The answer had no stations.'; return out; }
    if (r.truncated) { out.notes.push('The answer was cut off; everything that was complete is kept.'); }
    var names = {}, total = 0;
    zones.forEach(function (z) {
      total += z.stations.length;
      if (z.stations.length > 10) { out.notes.push('"' + (z.name || 'A zone') + '" has ' + z.stations.length + ' stations; 5 to 10 per room is easier to hold.'); }
      z.stations.forEach(function (s) {
        var k = norm(s.name);
        if (k) { names[k] = (names[k] || 0) + 1; }
        if (/\(guess/i.test(s.description)) { out.guessed++; }
      });
    });
    var dup = Object.keys(names).filter(function (k) { return names[k] > 1; }).length;
    if (dup) { out.notes.push(dup + ' station name' + (dup === 1 ? ' is' : 's are') + ' used twice; two stations with one name get swapped in your head.'); }
    if (total < 3) { out.notes.push('Fewer than 3 stations: that is more of a list than a route.'); }
    if (out.guessed) { out.notes.push(out.guessed + ' station' + (out.guessed === 1 ? ' was' : 's were') + ' guessed; check them against the real place.'); }
    out.zones = zones;
    return out;
  }
  function refKey(v) {
    var m = /^\s*\[?\s*i\s*(\d+)\s*\]?\s*$/i.exec(str(v));
    return m ? 'I' + (+m[1]) : '';
  }
  /** palace-images → {images [{ref,itemId,image,alternatives}], unknown, missing [refs the answer skipped], notes, error}. map = imagesInput().map */
  function parseImages(text, map) {
    var out = { images: [], unknown: 0, missing: [], notes: [], error: '' };
    var raw = [], r = parseLoose(text);
    if (r) {
      var v = r.value, list = Array.isArray(v) ? v : (v && (v.images || v.pictures)) || [];
      (Array.isArray(list) ? list : []).forEach(function (e) {
        if (!e || typeof e !== 'object') { return; }
        var alts = Array.isArray(e.alternatives) ? e.alternatives : (Array.isArray(e.alts) ? e.alts : []);
        raw.push({ ref: refKey(e.ref || e.id || e.item), image: trim(pick(e, ['image', 'picture', 'text', 'story'])), alternatives: alts.map(trim).filter(Boolean) });
      });
      if (r.truncated) { out.notes.push('The answer was cut off; the pictures that were complete are kept.'); }
    } else {
      String(text == null ? '' : text).split(/\r?\n/).forEach(function (l) {
        var m = /^\s*[-*]?\s*(?:\[\s*I(\d+)\s*\]\s*[:.)\-–—]?|I(\d+)\s*[:.)\-–—])\s*(.+)$/i.exec(l);
        if (m) { raw.push({ ref: 'I' + (+(m[1] || m[2])), image: m[3].trim(), alternatives: [] }); }
      });
      if (raw.length) { out.notes.push('The answer was a plain list; it was read line by line.'); }
    }
    if (!raw.length) { out.error = 'The answer had no pictures the page could read.'; return out; }
    var seen = {};
    raw.forEach(function (e) {
      if (!e.ref || !map || !map[e.ref]) { out.unknown++; return; }
      if (!e.image || seen[e.ref]) { return; }
      seen[e.ref] = true;
      out.images.push({ ref: e.ref, itemId: map[e.ref], image: e.image, alternatives: e.alternatives });
    });
    out.missing = Object.keys(map || {}).filter(function (k) { return !seen[k]; });
    if (out.unknown) { out.notes.push(out.unknown + ' picture' + (out.unknown === 1 ? ' was' : 's were') + ' for something that is not in the palace and ' + (out.unknown === 1 ? 'was' : 'were') + ' left out.'); }
    if (out.missing.length) { out.notes.push(out.missing.length + ' item' + (out.missing.length === 1 ? ' got' : 's got') + ' no picture.'); }
    if (!out.images.length) { out.error = 'None of the pictures matched an item.'; }
    return out;
  }

  /** palace-sketch → {svg, title, notes, error}. The drawing must be one small, harmless <svg> (see SNEPalace.svgOk). */
  function parseSketch(text) {
    var out = { svg: '', title: '', notes: [], error: '' };
    var s = str(text), svg = '', r = parseLoose(s);
    if (r && isObj(r.value)) {
      svg = str(r.value.svg || r.value.drawing || r.value.image);
      out.title = flat(r.value.title || r.value.name);
    }
    if (!svg) { var m = /<svg[\s\S]*<\/svg>/i.exec(s); if (m) { svg = m[0]; } }
    svg = svg.replace(/^\s*```[a-z]*\s*/i, '').replace(/\s*```\s*$/, '').trim();
    // a drawing that still carries JSON escapes (the answer was not valid JSON, so it was found as text)
    if (/\\"/.test(svg) && !/(^|[^\\])"/.test(svg)) { svg = svg.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\//g, '/'); }
    if (!svg) { out.error = 'The answer held no drawing the page could read. Try again.'; return out; }
    if (!/^<svg[^>]*\sxmlns\s*=/i.test(svg)) { svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"'); }
    if (!/^<svg[^>]*\sviewBox\s*=/i.test(svg)) { out.notes.push('The drawing has no viewBox, so it may be cropped.'); }
    if (!core().svgOk(svg)) { out.error = 'The drawing is not allowed: it may hold scripts, links or outside files, or it is too large.'; return out; }
    out.svg = svg;
    return out;
  }

  // ── long sources ────────────────────────────────────────────────────────────────────────────────
  function breakLong(text, max) {
    var parts = [], s = text;
    while (s.length > max) {
      var cut = -1, head = s.slice(0, max), i;
      i = head.lastIndexOf('\n'); if (i > max * 0.4) { cut = i; }
      if (cut < 0) { var m, re = /[.!?…。！？][)"'”’\]]*\s/g; while ((m = re.exec(head))) { if (m.index + m[0].length > max * 0.4) { cut = m.index + m[0].length - 1; } } }
      if (cut < 0) { i = head.lastIndexOf(' '); if (i > max * 0.4) { cut = i; } }
      if (cut < 0) { cut = max - 1; }
      parts.push(s.slice(0, cut + 1).trim());
      s = s.slice(cut + 1).replace(/^\s+/, '');
    }
    if (s.trim()) { parts.push(s.trim()); }
    return parts.filter(Boolean);
  }
  /** Cut a long text into pieces for several extract calls: at paragraph ends, then lines, sentences and spaces; nothing is lost. */
  function splitSource(text, o) {
    var max = Math.max(500, Math.round(o && o.maxChars) || SOURCE_CHARS);
    var s = String(text == null ? '' : text).replace(/\r\n?/g, '\n').trim();
    if (!s) { return []; }
    if (s.length <= max) { return [s]; }
    var parts = [], cur = '';
    var flush = function () { if (cur.trim()) { parts.push(cur.trim()); } cur = ''; };
    s.split(/\n{2,}/).forEach(function (para) {
      para = para.trim();
      if (!para) { return; }
      if (para.length > max) { flush(); breakLong(para, max).forEach(function (x) { parts.push(x); }); return; }
      if (cur && cur.length + 2 + para.length > max) { flush(); }
      cur = cur ? cur + '\n\n' + para : para;
    });
    flush();
    return parts;
  }
  /** Join the answers of several extract calls (in order, repeated items dropped). → {title, topic, items, skipped, notes} */
  function mergeExtracts(list) {
    var out = { title: '', topic: '', items: [], skipped: '', notes: [] }, seen = {}, dupes = 0, skipped = [];
    (list || []).forEach(function (r) {
      if (!r) { return; }
      if (!out.title && r.title) { out.title = r.title; }
      if (!out.topic && r.topic) { out.topic = r.topic; }
      if (r.skipped) { skipped.push(r.skipped); }
      (r.items || []).forEach(function (it) {
        var key = norm(it.text) + '|' + norm(it.detail);
        if (seen[key]) { dupes++; return; }
        seen[key] = true;
        out.items.push(it);
      });
      (r.notes || []).forEach(function (n) { if (!has(out.notes, n)) { out.notes.push(n); } });
    });
    if (dupes) { out.notes.push(dupes + ' item' + (dupes === 1 ? ' that appeared' : 's that appeared') + ' in more than one part ' + (dupes === 1 ? 'was' : 'were') + ' kept once.'); }
    out.skipped = skipped.join(' ');
    return out;
  }
  /** How many AI calls a build will make (for the progress line and the "this will take a while" note). */
  function estimate(o) {
    o = o || {};
    var parts = o.sourceChars ? Math.max(1, Math.ceil(o.sourceChars / SOURCE_CHARS)) : 0;
    var items = clampInt(o.itemCount, 0, 100000, 0), stations = o.hasStations ? 0 : 1;
    var images = items ? Math.ceil(items / IMAGE_BATCH) : 0;
    return { extractCalls: parts, stationCalls: stations, imageCalls: images, calls: parts + stations + images, oneCall: !parts && items <= QUICK_ITEMS };
  }

  // ── applying ────────────────────────────────────────────────────────────────────────────────────
  /** Put pictures on items. o: {only [itemIds], keepExisting, pick {itemId: 0 = main | 1.. = an alternative}}. → {palace, changed, skipped} */
  function applyImages(p, images, o) {
    o = o || {};
    var C = core(), q = p, changed = 0, skipped = 0, pickBy = o.pick || {};
    (images || []).forEach(function (im) {
      if (o.only && !has(o.only, im.itemId)) { return; }
      var all = [im.image].concat(im.alternatives || []);
      var text = all[Math.max(0, Math.min(all.length - 1, (pickBy[im.itemId] | 0)))];
      var hit = C.find(q, im.itemId);
      if (!trim(text) || !hit || hit.type !== 'item' || (o.keepExisting && trim(hit.item.image))) { skipped++; return; }
      var next = C.updateItem(q, im.itemId, { image: text });
      if (next !== q) { changed++; q = next; }
    });
    return { palace: q, changed: changed, skipped: skipped };
  }
  /** Use a designed route. mode 'append' adds the zones at the end; 'replace' swaps the whole route and puts the existing items
   *  back onto the new stations in order (their schedules start again). → {palace, notes, added} */
  function applyStations(p, zones, o) {
    o = o || {};
    var C = core(), notes = [], q = p, before = C.route(p).length;
    var list = (zones || []).filter(function (z) { return z && z.stations && z.stations.length; });
    if (!list.length) { return { palace: p, notes: ['There were no stations to use.'], added: 0, stations: before }; }
    if (o.mode !== 'replace') {
      list.forEach(function (z) {
        var n0 = q.zones.length;
        q = C.addZone(q, { name: z.name, color: z.color });
        if (q.zones.length === n0) { notes.push('The zone limit was reached; "' + (z.name || 'a zone') + '" was left out.'); return; }
        var zid = q.zones[q.zones.length - 1].id;
        z.stations.forEach(function (s) {
          var b = q;
          q = C.addStation(q, zid, { name: s.name, description: s.description, leadIn: s.leadIn });
          if (q === b) { notes.push('The station limit was reached; "' + (s.name || 'a station') + '" was left out.'); }
        });
      });
      return { palace: q, notes: notes, added: C.route(q).length - before, stations: C.route(q).length };
    }
    var oldItems = C.itemsFlat(p).map(function (f) { return f.item; });
    var raw = Object.assign({}, p, { zones: list.map(function (z) {
      return { name: z.name, color: z.color, stations: z.stations.map(function (s) { return { name: s.name, description: s.description, leadIn: s.leadIn, items: [] }; }) };
    }) });
    q = C.normalize(raw, { notes: notes });
    q.updatedAt = C.nowIso();
    var total = C.route(q).length;
    if (oldItems.length) {
      var per = o.perStation ? clampInt(o.perStation, 1, 6, 1) : Math.min(3, Math.max(1, Math.ceil(oldItems.length / Math.max(1, total))));
      var d = C.distributeItems(q, oldItems, { mode: 'fill-up', perStation: per, createStations: true });
      q = d.palace;
      if (d.created) { notes.push(d.created + ' extra station' + (d.created === 1 ? ' was' : 's were') + ' added at the end for your items.'); }
      if (d.overflow) { notes.push(d.overflow + ' item(s) did not fit and were left out.'); }
    }
    return { palace: q, notes: notes, added: C.route(q).length - before, stations: C.route(q).length };
  }

  return {
    __v: 1, TASKS: TASKS, STYLES: STYLES, QUICK_ITEMS: QUICK_ITEMS, IMAGE_BATCH: IMAGE_BATCH, SOURCE_CHARS: SOURCE_CHARS, MAX_EXTRACT: MAX_EXTRACT,
    normOptions: normOptions, routeText: routeText, itemLines: itemLines, refs: refs, selectItems: selectItems, batches: batches,
    buildInput: buildInput, extractInput: extractInput, stationsInput: stationsInput, imagesInput: imagesInput, askInput: askInput, sketchInput: sketchInput, SKETCH_STYLES: SKETCH_STYLES,
    parseLoose: parseLoose, parseBuild: parseBuild, parseExtract: parseExtract, parseStations: parseStations, parseImages: parseImages, parseSketch: parseSketch,
    missingItems: missingItems, splitSource: splitSource, mergeExtracts: mergeExtracts, estimate: estimate,
    applyImages: applyImages, applyStations: applyStations
  };
}));
