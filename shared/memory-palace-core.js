/**
 * 🏛 Memory palace — the pure model (no DOM, no network). Classic script (self.SNEPalace) for pages and the service
 * worker, also module.exports for tests. The method of loci: stations along a fixed route in a place you know, vivid images
 * placed on them, walked in order, recalled forwards / backwards / at random, and reviewed on a spaced schedule.
 *
 * MODEL (format 'sne-memory-palace', v 1; every function returns NEW objects, the input is never changed)
 *   Palace  {format, v, id, title, method real|route|body|imaginary|peg|blank, topic, description, notes, createdAt, updatedAt,
 *            status active|retired, retiredAt (ISO, '' while active), uses [{at, title, topic, items, stations}] (what the route carried before it was reused),
 *            settings {lingerSec 5–300 (20), markEvery 0–50 (5), maxPerStation 1–6 (3), markerImage, voice, voiceLang, rate, autoAdvance},
 *            plan {data (png / jpeg / webp / gif data URL), w, h} | null, zones [Zone], stats {walks, lastWalk, sessions, lastSession, days}}
 *   Zone    {id, name, color (COLORS), notes, stations [Station]}
 *   Station {id, name, description (what makes it unique), leadIn (the path from the previous station), photo | null, pos {x, y} | null,
 *            imagePrompt (text for an image model; '' = the page writes one from the station and its items), items [Item], srs {stage, ease, due, last, interval, reps, lapses, log}}
 *   Item    {id, kind (KINDS), text (what to remember), detail (meaning / answer), image (your vivid image), art | null}
 *   Art     {kind 'icon', name (a Lucide icon name), color (COLORS)} | {kind 'emoji', emoji, color} | {kind 'photo', data (png / jpeg / webp / gif data URL)} |
 *           {kind 'svg', data (one small <svg> drawing, no scripts, no links)}. The picture an item is shown with next to its words (see COLOR_HEX).
 *   The route is the stations in zone order; their global position is the station number the walk and the drills use.
 *
 * API
 *   create(opts) / fromSeed(seed) / normalize(raw, {notes}) / clone(p, {title}) — palaces (normalize is the strict sanitiser every import goes through)
 *   route(p) / find(p, id) / stats(p) / itemsFlat(p) — reads
 *   addZone / updateZone / removeZone / moveZone, addStation / updateStation / removeStation / moveStation / moveStationBy,
 *   addItem / updateItem / removeItem / moveItem, updateMeta / updateSettings / setPlan / setPos / clearPositions / freezePositions — edits
 *   retire(p) / unretire(p) / reuse(p, {topic, title}) — end a palace's life (no more reviews) or give its route to new material (items, saved image prompts and progress cleared, the old topic logged)
 *   layout(p) → {width, height, mode auto|manual|plan, zones [{id, x, y, w, h}], stations {id: {x, y}}, path [id], unplaced [id]}; routeIssues(p); placeNear(lay, prevId)
 *   toJSON / toBundle / parseJSON, toMarkdown / fromMarkdown, toCsv / fromCsv, toAnki, parseRouteLines / parseItemLines / distributeItems, fileName
 * Text is never cut: names, descriptions and images keep every character. Counts are bounded (LIMITS) so a hostile file cannot
 * build an endless palace; anything dropped is named in the notes of the import.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalace = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FORMAT = 'sne-memory-palace';
  var BUNDLE = 'sne-memory-palace-bundle';
  var VERSION = 1;

  var METHODS = [
    { id: 'real', icon: '🏠', label: 'A place I know', blurb: 'Your home, school or workplace — you already know every corner by heart. The classic, and the best choice for most people.', bestFor: 'Anything, from a few facts to hundreds.' },
    { id: 'route', icon: '🚶', label: 'A route I walk', blurb: 'Landmarks on a walk or a commute, in the order you pass them. The order keeps itself.', bestFor: 'Ordered lists, speeches, steps of a process.' },
    { id: 'body', icon: '🧍', label: 'My body', blurb: 'Head to toe: it is always with you and its order never changes. Short, fast, portable.', bestFor: '10–20 short items, quick lists.' },
    { id: 'imaginary', icon: '🏰', label: 'An imagined place', blurb: 'Design a castle, a ship or a garden and picture it first. Use it when you have run out of real places.', bestFor: 'When you need a second or third palace.' },
    { id: 'peg', icon: '🔢', label: 'Number pegs', blurb: 'Fixed hooks for the numbers 1–10 (tie, Noah, ma …) so every item also has its number.', bestFor: 'Numbered lists, exact positions.' },
    { id: 'blank', icon: '✏️', label: 'Blank', blurb: 'Start empty and add your own zones and stations.', bestFor: 'You know exactly what you want.' }
  ];
  var KINDS = [
    { id: 'point', label: 'Key point / concept' }, { id: 'list', label: 'List item' }, { id: 'number', label: 'Number' },
    { id: 'word', label: 'Word / vocabulary' }, { id: 'name', label: 'Name or face' }, { id: 'date', label: 'Date' },
    { id: 'definition', label: 'Definition / formula' }, { id: 'other', label: 'Other' }
  ];
  var COLORS = ['pink', 'blue', 'green', 'amber', 'teal', 'orange', 'red', 'slate'];
  var LIMITS = { zones: 60, stationsPerZone: 150, stations: 800, itemsPerStation: 12, log: 30, days: 400, palaces: 300, artPhoto: 1500000, artSvg: 40000 };
  /** The colour of each COLORS name as a hex code (art tiles, diagram styles, the video). */
  var COLOR_HEX = { pink: '#e20074', blue: '#2563eb', green: '#16a34a', amber: '#d97706', teal: '#0d9488', orange: '#ea580c', red: '#dc2626', slate: '#64748b' };
  var ART_KINDS = ['icon', 'emoji', 'photo', 'svg'];
  var MAX_USES = 20; // how many earlier uses of a reused route are remembered
  var DEFAULT_SETTINGS = { lingerSec: 20, markEvery: 5, maxPerStation: 3, markerImage: 'a bright golden hand waving at you', voice: false, voiceLang: 'en', rate: 1, autoAdvance: false };
  var GRADES = ['again', 'hard', 'good', 'easy'];
  var PIC_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
  var CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
  var ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz';

  var METHOD_IDS = METHODS.map(function (m) { return m.id; });
  var KIND_IDS = KINDS.map(function (k) { return k.id; });

  // ── tiny helpers ────────────────────────────────────────────────────────────────────────────────
  var rng = Math.random;
  var clock = function () { return Date.now(); };
  function setRandom(fn) { rng = typeof fn === 'function' ? fn : Math.random; }
  function setClock(fn) { clock = typeof fn === 'function' ? fn : function () { return Date.now(); }; }
  function nowIso() { return new Date(clock()).toISOString(); }
  function uid(prefix) {
    var s = '';
    for (var i = 0; i < 9; i++) { s += ALPHA.charAt(Math.floor(rng() * ALPHA.length) % ALPHA.length); }
    return (prefix || 'x') + '_' + s;
  }
  function str(v) { return typeof v === 'string' ? v : (typeof v === 'number' || typeof v === 'boolean') ? String(v) : ''; }
  function clean(v) { return str(v).replace(CTRL, '').replace(/\r\n?/g, '\n'); }
  function oneLine(v) { return clean(v).replace(/\s*\n\s*/g, ' '); }
  function tidy(v) { return clean(v).replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, ''); }
  function trimLine(v) { return oneLine(v).trim(); }
  function num(v, lo, hi, def) {
    var n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
    if (!isFinite(n)) { n = def; }
    return Math.min(hi, Math.max(lo, n));
  }
  function int(v, lo, hi, def) { return Math.round(num(v, lo, hi, def)); }
  function iso(v) {
    if (typeof v !== 'string' || !v) { return ''; }
    var t = Date.parse(v);
    return isFinite(t) ? new Date(t).toISOString() : '';
  }
  function has(list, v) { return list.indexOf(v) >= 0; }
  function idOk(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v); }
  function uniqueId(v, seen, prefix) {
    var id = idOk(v) ? v : uid(prefix);
    while (seen[id]) { id = uid(prefix); }
    seen[id] = true;
    return id;
  }
  function picture(v) {
    if (!v || typeof v !== 'object') { return null; }
    var d = str(v.data);
    if (!PIC_RE.test(d)) { return null; }
    return { data: d, w: int(v.w, 1, 20000, 0), h: int(v.h, 1, 20000, 0) };
  }
  var ICON_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
  var SVG_BAD = /<\s*(?:script|foreignObject|iframe|object|embed|image|audio|video|a)[\s>\/]|\bon[a-z]+\s*=|javascript:|<!ENTITY|<!DOCTYPE|@import|(?:href|src)\s*=\s*["']?\s*(?:https?:|\/\/|data:)|url\(\s*["']?\s*(?:https?:|\/\/|data:)/i;
  /** One small, harmless drawing: an <svg> root, no scripts, no links, no outside files, a bounded size. */
  function svgOk(s) {
    var t = typeof s === 'string' ? s.trim() : '';
    return t.length > 0 && t.length <= LIMITS.artSvg && /^<svg[\s>]/i.test(t) && /<\/svg>\s*$/i.test(t) && !SVG_BAD.test(t);
  }
  /** The picture of an item as the model keeps it, or null when it is not a valid icon, emoji, picture or drawing. */
  function normArt(v) {
    if (!v || typeof v !== 'object') { return null; }
    var kind = str(v.kind), color = has(COLORS, v.color) ? v.color : 'pink';
    if (kind === 'icon') { var n = str(v.name).trim().toLowerCase(); return ICON_RE.test(n) ? { kind: 'icon', name: n, color: color } : null; }
    if (kind === 'emoji') { var e = oneLine(v.emoji).trim(); return e && e.length <= 16 && !/[<>&"']/.test(e) ? { kind: 'emoji', emoji: e, color: color } : null; }
    if (kind === 'photo') { var d = str(v.data); return PIC_RE.test(d) && d.length <= LIMITS.artPhoto ? { kind: 'photo', data: d } : null; }
    if (kind === 'svg') { return svgOk(v.data) ? { kind: 'svg', data: v.data.trim() } : null; }
    return null;
  }
  function position(v) {
    if (!v || typeof v !== 'object' || typeof v.x !== 'number' || typeof v.y !== 'number' || !isFinite(v.x) || !isFinite(v.y)) { return null; }
    return { x: Math.round(Math.min(20000, Math.max(0, v.x)) * 10) / 10, y: Math.round(Math.min(20000, Math.max(0, v.y)) * 10) / 10 };
  }

  // ── normalisers (every import and every load goes through these) ──────────────────────────────────
  function newSrs() { return { stage: 0, ease: 1, due: '', last: '', interval: 0, reps: 0, lapses: 0, log: [] }; }
  function normSrs(v) {
    var s = v && typeof v === 'object' ? v : {};
    var out = newSrs();
    out.stage = int(s.stage, 0, 8, 0);
    out.ease = Math.round(num(s.ease, 0.7, 2, 1) * 100) / 100;
    out.due = iso(s.due);
    out.last = iso(s.last);
    out.interval = Math.round(num(s.interval, 0, 3650, 0) * 1000) / 1000;
    out.reps = int(s.reps, 0, 100000, 0);
    out.lapses = int(s.lapses, 0, 100000, 0);
    var log = Array.isArray(s.log) ? s.log : [];
    for (var i = Math.max(0, log.length - LIMITS.log); i < log.length; i++) {
      var e = log[i];
      if (!e || typeof e !== 'object' || !iso(e.at) || !has(GRADES, e.grade)) { continue; }
      out.log.push({ at: iso(e.at), grade: e.grade, ms: int(e.ms, 0, 3600000, 0), drill: /^[a-z-]{1,20}$/.test(str(e.drill)) ? e.drill : '' });
    }
    return out;
  }
  function normStats(v) {
    var s = v && typeof v === 'object' ? v : {};
    var out = { walks: int(s.walks, 0, 1000000, 0), lastWalk: iso(s.lastWalk), sessions: int(s.sessions, 0, 1000000, 0), lastSession: iso(s.lastSession), days: {} };
    var days = s.days && typeof s.days === 'object' ? s.days : {};
    var keys = Object.keys(days).filter(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); }).sort();
    keys = keys.slice(Math.max(0, keys.length - LIMITS.days));
    keys.forEach(function (k) {
      var d = days[k] && typeof days[k] === 'object' ? days[k] : {};
      out.days[k] = { n: int(d.n, 0, 100000, 0), ok: int(d.ok, 0, 100000, 0) };
    });
    return out;
  }
  function normUses(v) {
    var list = Array.isArray(v) ? v : [], out = [];
    list.forEach(function (u) {
      var r = u && typeof u === 'object' ? u : {}, at = iso(r.at);
      if (!at) { return; }
      out.push({ at: at, title: trimLine(r.title), topic: tidy(r.topic), items: int(r.items, 0, 100000, 0), stations: int(r.stations, 0, 100000, 0) });
    });
    return out.slice(Math.max(0, out.length - MAX_USES));
  }
  function normSettings(v) {
    var s = v && typeof v === 'object' ? v : {};
    var d = DEFAULT_SETTINGS;
    return {
      lingerSec: int(s.lingerSec, 5, 300, d.lingerSec),
      markEvery: int(s.markEvery, 0, 50, d.markEvery),
      maxPerStation: int(s.maxPerStation, 1, 6, d.maxPerStation),
      markerImage: trimLine(s.markerImage) || d.markerImage,
      voice: s.voice === true,
      voiceLang: /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(str(s.voiceLang)) ? s.voiceLang : d.voiceLang,
      rate: Math.round(num(s.rate, 0.5, 3, 1) * 100) / 100,
      autoAdvance: s.autoAdvance === true
    };
  }
  function normItem(v, seen) {
    var r = v && typeof v === 'object' ? v : {};
    var it = { id: uniqueId(r.id, seen, 'i'), kind: has(KIND_IDS, r.kind) ? r.kind : 'point', text: tidy(r.text), detail: tidy(r.detail), image: tidy(r.image), art: normArt(r.art) };
    return it;
  }
  function normStation(v, seen, itemSeen, notes, n) {
    var r = v && typeof v === 'object' ? v : {};
    var st = {
      id: uniqueId(r.id, seen, 's'), name: trimLine(r.name) || 'Station ' + n, description: tidy(r.description), leadIn: trimLine(r.leadIn),
      photo: picture(r.photo), pos: position(r.pos), imagePrompt: tidy(r.imagePrompt), items: [], srs: normSrs(r.srs)
    };
    if (r.photo && !st.photo) { notes.push('Picture of "' + st.name + '" left out (only png, jpeg, webp and gif pictures are accepted).'); }
    var items = Array.isArray(r.items) ? r.items : [];
    var dropped = 0, badArt = 0;
    items.forEach(function (it) {
      if (st.items.length >= LIMITS.itemsPerStation) { dropped++; return; }
      var ni = normItem(it, itemSeen);
      if (it && typeof it === 'object' && it.art && !ni.art) { badArt++; }
      if (!ni.text && !ni.detail && !ni.image && !ni.art) { return; }
      st.items.push(ni);
    });
    if (dropped) { notes.push(dropped + ' item(s) of "' + st.name + '" left out (more than ' + LIMITS.itemsPerStation + ' on one station).'); }
    if (badArt) { notes.push(badArt + ' picture(s) of items on "' + st.name + '" left out (not a valid icon, emoji, picture or drawing).'); }
    return st;
  }
  function normalize(raw, opts) {
    opts = opts || {};
    var notes = Array.isArray(opts.notes) ? opts.notes : [];
    var r = raw && typeof raw === 'object' ? raw : {};
    var seen = Object.create(null), stSeen = Object.create(null), itSeen = Object.create(null), zSeen = Object.create(null);
    var now = nowIso();
    var p = {
      format: FORMAT, v: VERSION, id: uniqueId(r.id, seen, 'p'), title: trimLine(r.title) || 'Untitled palace',
      method: has(METHOD_IDS, r.method) ? r.method : 'real', topic: tidy(r.topic), description: tidy(r.description), notes: tidy(r.notes),
      createdAt: iso(r.createdAt) || now, updatedAt: iso(r.updatedAt) || iso(r.createdAt) || now,
      status: r.status === 'retired' ? 'retired' : 'active', retiredAt: r.status === 'retired' ? (iso(r.retiredAt) || now) : '', uses: normUses(r.uses),
      settings: normSettings(r.settings), plan: picture(r.plan), zones: [], stats: normStats(r.stats)
    };
    if (r.plan && !p.plan) { notes.push('The floor plan picture was left out (only png, jpeg, webp and gif pictures are accepted).'); }
    var zones = Array.isArray(r.zones) ? r.zones : [];
    var total = 0, droppedZ = 0, droppedS = 0;
    zones.forEach(function (z) {
      if (p.zones.length >= LIMITS.zones) { droppedZ++; return; }
      var zr = z && typeof z === 'object' ? z : {};
      var zi = p.zones.length;
      var zone = { id: uniqueId(zr.id, zSeen, 'z'), name: trimLine(zr.name) || 'Zone ' + (zi + 1), color: has(COLORS, zr.color) ? zr.color : COLORS[zi % COLORS.length], notes: tidy(zr.notes), stations: [] };
      var sts = Array.isArray(zr.stations) ? zr.stations : [];
      sts.forEach(function (s) {
        if (zone.stations.length >= LIMITS.stationsPerZone || total >= LIMITS.stations) { droppedS++; return; }
        total++;
        zone.stations.push(normStation(s, stSeen, itSeen, notes, total));
      });
      p.zones.push(zone);
    });
    if (droppedZ) { notes.push(droppedZ + ' zone(s) left out (more than ' + LIMITS.zones + ').'); }
    if (droppedS) { notes.push(droppedS + ' station(s) left out (limits: ' + LIMITS.stationsPerZone + ' per zone, ' + LIMITS.stations + ' in all).'); }
    if (typeof r.v === 'number' && r.v > VERSION) { notes.push('This file was made by a newer version; fields this version does not know were ignored.'); }
    return p;
  }

  // ── factories ───────────────────────────────────────────────────────────────────────────────────
  /** The templates / examples module, looked up when it is needed (a page loads it as a classic script, Node requires it). */
  function dataModule() {
    var g = typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (g && g.SNEPalaceData) { return g.SNEPalaceData; }
    if (typeof require === 'function') { try { return require('./memory-palace-data.js'); } catch (e) { return null; } }
    return null;
  }
  function create(opts) {
    opts = opts || {};
    var method = has(METHOD_IDS, opts.method) ? opts.method : 'real';
    var data = dataModule();
    var tpl = null;
    if (opts.template && data && data.template) { tpl = data.template(opts.template); }
    var seed = tpl ? JSON.parse(JSON.stringify(tpl)) : { zones: [{ name: 'Zone 1', stations: [] }] };
    seed.title = trimLine(opts.title) || (tpl && tpl.title) || 'My memory palace';
    seed.method = tpl && tpl.method ? tpl.method : method;
    seed.topic = tidy(opts.topic) || '';
    if (opts.description) { seed.description = tidy(opts.description); }
    if (opts.settings) { seed.settings = opts.settings; }
    return fromSeed(seed);
  }
  /** A seed is a palace without ids / progress (templates, examples, AI answers): ids are generated. */
  function fromSeed(seed) {
    var p = normalize(seed, { notes: [] });
    p.createdAt = p.updatedAt = nowIso();
    return p;
  }
  function clone(p, opts) {
    opts = opts || {};
    // normalize() builds new objects all the way down, so the copy shares nothing with the original; new ids so it never collides
    var out = normalize(p, { notes: [] });
    out.id = uid('p');
    if (opts.title != null && trimLine(opts.title)) { out.title = trimLine(opts.title); }
    out.zones.forEach(function (z) {
      z.id = uid('z');
      z.stations.forEach(function (s) { s.id = uid('s'); s.items.forEach(function (it) { it.id = uid('i'); }); if (opts.keepProgress !== true) { s.srs = newSrs(); } });
    });
    if (opts.keepProgress !== true) { out.stats = normStats(null); out.uses = []; }
    if (opts.keepStatus !== true) { out.status = 'active'; out.retiredAt = ''; }
    out.createdAt = out.updatedAt = nowIso();
    return out;
  }

  // ── reads ───────────────────────────────────────────────────────────────────────────────────────
  function indexById(list, id) {
    for (var i = 0; i < list.length; i++) { if (list[i].id === id) { return i; } }
    return -1;
  }
  /** The route: every station in order with its global number (1-based) and zone. */
  function route(p) {
    var out = [], n = 0;
    (p && p.zones || []).forEach(function (z, zi) {
      z.stations.forEach(function (s, si) { n++; out.push({ station: s, zone: z, index: n, zoneIndex: zi, indexInZone: si + 1 }); });
    });
    return out;
  }
  function find(p, id) {
    if (!p || !id) { return null; }
    for (var zi = 0; zi < p.zones.length; zi++) {
      var z = p.zones[zi];
      if (z.id === id) { return { type: 'zone', zone: z, zoneIndex: zi }; }
      for (var si = 0; si < z.stations.length; si++) {
        var s = z.stations[si];
        if (s.id === id) { return { type: 'station', zone: z, station: s, zoneIndex: zi, stationIndex: si }; }
        for (var ii = 0; ii < s.items.length; ii++) {
          if (s.items[ii].id === id) { return { type: 'item', zone: z, station: s, item: s.items[ii], zoneIndex: zi, stationIndex: si, itemIndex: ii }; }
        }
      }
    }
    return null;
  }
  /** The 1-based number of a station on the route (0 when it is not there). */
  function numberOf(p, stationId) {
    var rt = route(p);
    for (var i = 0; i < rt.length; i++) { if (rt[i].station.id === stationId) { return rt[i].index; } }
    return 0;
  }
  function itemsFlat(p) {
    var out = [];
    route(p).forEach(function (r) { r.station.items.forEach(function (it, k) { out.push({ item: it, station: r.station, zone: r.zone, index: r.index, itemIndex: k }); }); });
    return out;
  }
  function stats(p) {
    var rt = route(p), s = { zones: (p && p.zones || []).length, stations: rt.length, items: 0, filled: 0, empty: 0, photos: 0, art: 0, byKind: {}, capacity: 0 };
    rt.forEach(function (r) {
      var n = r.station.items.length;
      s.items += n;
      if (n) { s.filled++; } else { s.empty++; }
      if (r.station.photo) { s.photos++; }
      r.station.items.forEach(function (it) { s.byKind[it.kind] = (s.byKind[it.kind] || 0) + 1; if (it.art) { s.art++; } });
    });
    s.capacity = rt.length * (p && p.settings ? p.settings.maxPerStation : DEFAULT_SETTINGS.maxPerStation);
    return s;
  }
  function idsIn(p) {
    var seen = Object.create(null);
    seen[p.id] = true;
    p.zones.forEach(function (z) {
      seen[z.id] = true;
      z.stations.forEach(function (s) { seen[s.id] = true; s.items.forEach(function (it) { seen[it.id] = true; }); });
    });
    return seen;
  }

  // ── edits (all pure: a changed palace is a new object, an unchanged one comes back as the same object) ──
  function assign(a, b) { return Object.assign({}, a, b); }
  function stamp(p, patch) { return assign(p, assign(patch || {}, { updatedAt: nowIso() })); }
  function sameValue(a, b) { return a === b || (a && b && typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b)); }
  function differs(obj, patch) {
    return Object.keys(patch).some(function (k) { return !sameValue(obj[k], patch[k]); });
  }
  function stationPatch(patch) {
    var o = {};
    if (patch && 'name' in patch) { o.name = oneLine(patch.name); }
    if (patch && 'description' in patch) { o.description = clean(patch.description); }
    if (patch && 'leadIn' in patch) { o.leadIn = oneLine(patch.leadIn); }
    if (patch && 'photo' in patch) { o.photo = picture(patch.photo); }
    if (patch && 'pos' in patch) { o.pos = position(patch.pos); }
    if (patch && 'imagePrompt' in patch) { o.imagePrompt = tidy(patch.imagePrompt); }
    if (patch && 'srs' in patch) { o.srs = normSrs(patch.srs); }
    return o;
  }
  function itemPatch(patch) {
    var o = {};
    if (patch && 'kind' in patch && has(KIND_IDS, patch.kind)) { o.kind = patch.kind; }
    if (patch && 'text' in patch) { o.text = clean(patch.text); }
    if (patch && 'detail' in patch) { o.detail = clean(patch.detail); }
    if (patch && 'image' in patch) { o.image = clean(patch.image); }
    if (patch && 'art' in patch) { o.art = normArt(patch.art); }
    return o;
  }
  /** Rebuild the palace with one station replaced by fn(station, zone). */
  function mapStation(p, id, fn) {
    var hit = find(p, id);
    if (!hit || hit.type !== 'station') { return p; }
    var next = fn(hit.station, hit.zone);
    if (next === hit.station) { return p; }
    var zones = p.zones.slice();
    var sts = hit.zone.stations.slice();
    sts[hit.stationIndex] = next;
    zones[hit.zoneIndex] = assign(hit.zone, { stations: sts });
    return stamp(p, { zones: zones });
  }
  function mapZone(p, id, fn) {
    var i = indexById(p.zones, id);
    if (i < 0) { return p; }
    var next = fn(p.zones[i]);
    if (next === p.zones[i]) { return p; }
    var zones = p.zones.slice();
    zones[i] = next;
    return stamp(p, { zones: zones });
  }

  function updateMeta(p, patch) {
    var o = {};
    if (patch && 'title' in patch && trimLine(patch.title)) { o.title = oneLine(patch.title); }
    if (patch && 'topic' in patch) { o.topic = clean(patch.topic); }
    if (patch && 'description' in patch) { o.description = clean(patch.description); }
    if (patch && 'notes' in patch) { o.notes = clean(patch.notes); }
    if (patch && 'method' in patch && has(METHOD_IDS, patch.method)) { o.method = patch.method; }
    return differs(p, o) ? stamp(p, o) : p;
  }
  function updateSettings(p, patch) {
    var s = normSettings(assign(p.settings, patch || {}));
    return differs(p.settings, s) ? stamp(p, { settings: s }) : p;
  }
  function setPlan(p, plan) {
    var pic = picture(plan);
    return sameValue(p.plan, pic) ? p : stamp(p, { plan: pic });
  }
  /** A retired palace is one you know for good: it stops asking for reviews but stays to be read, exported or reused. */
  function retire(p) {
    return p.status === 'retired' ? p : stamp(p, { status: 'retired', retiredAt: nowIso() });
  }
  function unretire(p) {
    return p.status === 'retired' ? stamp(p, { status: 'active', retiredAt: '' }) : p;
  }
  /**
   * Give the route to new material. The items and the image prompts saved for the stations go and every station starts its review schedule again, because pictures from the old
   * material would otherwise fight the new ones (interference). The old topic and its size are kept in `uses`; practice days stay.
   */
  function reuse(p, opts) {
    opts = opts || {};
    var st = stats(p);
    var uses = (p.uses || []).concat([{ at: nowIso(), title: p.title, topic: p.topic || '', items: st.items, stations: st.stations }]);
    var zones = p.zones.map(function (z) { return assign(z, { stations: z.stations.map(function (s) { return assign(s, { items: [], imagePrompt: '', srs: newSrs() }); }) }); });
    var patch = { zones: zones, uses: uses.slice(Math.max(0, uses.length - MAX_USES)), status: 'active', retiredAt: '' };
    if (opts.topic != null) { patch.topic = clean(opts.topic); }
    if (opts.title != null && trimLine(opts.title)) { patch.title = oneLine(opts.title); }
    if (opts.description != null) { patch.description = clean(opts.description); }
    return stamp(p, patch);
  }

  function addZone(p, seed, index) {
    if (p.zones.length >= LIMITS.zones) { return p; }
    var s = seed && typeof seed === 'object' ? seed : {};
    var seen = idsIn(p);
    var zi = p.zones.length;
    var z = { id: uniqueId(s.id, seen, 'z'), name: oneLine(s.name) || 'Zone ' + (zi + 1), color: has(COLORS, s.color) ? s.color : COLORS[zi % COLORS.length], notes: clean(s.notes), stations: [] };
    var zones = p.zones.slice();
    var at = typeof index === 'number' ? Math.max(0, Math.min(zones.length, index)) : zones.length;
    zones.splice(at, 0, z);
    return stamp(p, { zones: zones });
  }
  function updateZone(p, id, patch) {
    return mapZone(p, id, function (z) {
      var o = {};
      if (patch && 'name' in patch) { o.name = oneLine(patch.name); }
      if (patch && 'color' in patch && has(COLORS, patch.color)) { o.color = patch.color; }
      if (patch && 'notes' in patch) { o.notes = clean(patch.notes); }
      return differs(z, o) ? assign(z, o) : z;
    });
  }
  function removeZone(p, id) {
    var i = indexById(p.zones, id);
    if (i < 0) { return p; }
    var zones = p.zones.slice();
    zones.splice(i, 1);
    return stamp(p, { zones: zones });
  }
  function moveZone(p, id, delta) {
    var i = indexById(p.zones, id), j = i + (delta < 0 ? -1 : 1);
    if (i < 0 || !delta || j < 0 || j >= p.zones.length) { return p; }
    var zones = p.zones.slice();
    var t = zones[i]; zones[i] = zones[j]; zones[j] = t;
    return stamp(p, { zones: zones });
  }

  function addStation(p, zoneId, seed, index) {
    var zi = indexById(p.zones, zoneId);
    if (zi < 0) { return p; }
    var zone = p.zones[zi];
    var total = route(p).length;
    if (zone.stations.length >= LIMITS.stationsPerZone || total >= LIMITS.stations) { return p; }
    var seen = idsIn(p);
    var st = normStation(seed, seen, seen, [], total + 1);
    // normStation keeps trimmed text; keep what the caller gave for a station created from an editor
    var zones = p.zones.slice();
    var sts = zone.stations.slice();
    var at = typeof index === 'number' ? Math.max(0, Math.min(sts.length, index)) : sts.length;
    sts.splice(at, 0, st);
    zones[zi] = assign(zone, { stations: sts });
    return stamp(p, { zones: zones });
  }
  function updateStation(p, id, patch) {
    return mapStation(p, id, function (s) {
      var o = stationPatch(patch);
      return differs(s, o) ? assign(s, o) : s;
    });
  }
  function removeStation(p, id) {
    var hit = find(p, id);
    if (!hit || hit.type !== 'station') { return p; }
    var sts = hit.zone.stations.slice();
    sts.splice(hit.stationIndex, 1);
    var zones = p.zones.slice();
    zones[hit.zoneIndex] = assign(hit.zone, { stations: sts });
    return stamp(p, { zones: zones });
  }
  /** Move a station to a zone / index (index = its place in that zone once the station is taken out). */
  function moveStation(p, id, to) {
    var hit = find(p, id);
    if (!hit || hit.type !== 'station' || !to) { return p; }
    var zi = indexById(p.zones, to.zoneId != null ? to.zoneId : hit.zone.id);
    if (zi < 0) { return p; }
    var zones = p.zones.slice();
    var from = hit.zone.stations.slice();
    from.splice(hit.stationIndex, 1);
    zones[hit.zoneIndex] = assign(hit.zone, { stations: from });
    var dest = zones[zi].stations.slice();
    if (dest.length >= LIMITS.stationsPerZone && zi !== hit.zoneIndex) { return p; }
    var at = typeof to.index === 'number' ? Math.max(0, Math.min(dest.length, to.index)) : dest.length;
    dest.splice(at, 0, hit.station);
    zones[zi] = assign(zones[zi], { stations: dest });
    if (zi === hit.zoneIndex && at === hit.stationIndex) { return p; }
    return stamp(p, { zones: zones });
  }
  /** One step earlier / later on the whole route; at the edge of a zone the station crosses into the next one. */
  function moveStationBy(p, id, delta) {
    var hit = find(p, id);
    if (!hit || hit.type !== 'station' || !delta) { return p; }
    var zi = hit.zoneIndex, si = hit.stationIndex, zones = p.zones, z = hit.zone, target;
    if (delta < 0) {
      if (si > 0) { target = { zoneId: z.id, index: si - 1 }; }
      else if (zi > 0) { target = { zoneId: zones[zi - 1].id, index: zones[zi - 1].stations.length }; }
      else { return p; }
    } else if (si < z.stations.length - 1) { target = { zoneId: z.id, index: si + 1 }; }
    else if (zi < zones.length - 1) { target = { zoneId: zones[zi + 1].id, index: 0 }; }
    else { return p; }
    return moveStation(p, id, target);
  }

  function addItem(p, stationId, seed) {
    return mapStation(p, stationId, function (s) {
      if (s.items.length >= LIMITS.itemsPerStation) { return s; }
      var seen = idsIn(p);
      var r = seed && typeof seed === 'object' ? seed : {};
      var it = { id: uniqueId(r.id, seen, 'i'), kind: has(KIND_IDS, r.kind) ? r.kind : 'point', text: clean(r.text), detail: clean(r.detail), image: clean(r.image), art: normArt(r.art) };
      return assign(s, { items: s.items.concat([it]) });
    });
  }
  function updateItem(p, itemId, patch) {
    var hit = find(p, itemId);
    if (!hit || hit.type !== 'item') { return p; }
    var o = itemPatch(patch);
    if (!differs(hit.item, o)) { return p; }
    return mapStation(p, hit.station.id, function (s) {
      var items = s.items.slice();
      items[hit.itemIndex] = assign(hit.item, o);
      return assign(s, { items: items });
    });
  }
  function removeItem(p, itemId) {
    var hit = find(p, itemId);
    if (!hit || hit.type !== 'item') { return p; }
    return mapStation(p, hit.station.id, function (s) {
      var items = s.items.slice();
      items.splice(hit.itemIndex, 1);
      return assign(s, { items: items });
    });
  }
  /** Move an item to another station (end of its list) or, with delta, one place up / down in its own station. */
  function moveItem(p, itemId, to) {
    var hit = find(p, itemId);
    if (!hit || hit.type !== 'item' || !to) { return p; }
    if (typeof to.delta === 'number') {
      var j = hit.itemIndex + (to.delta < 0 ? -1 : 1);
      if (!to.delta || j < 0 || j >= hit.station.items.length) { return p; }
      return mapStation(p, hit.station.id, function (s) {
        var items = s.items.slice();
        var t = items[hit.itemIndex]; items[hit.itemIndex] = items[j]; items[j] = t;
        return assign(s, { items: items });
      });
    }
    var dest = find(p, to.stationId);
    if (!dest || dest.type !== 'station' || dest.station.id === hit.station.id || dest.station.items.length >= LIMITS.itemsPerStation) { return p; }
    var q = removeItem(p, itemId);
    return mapStation(q, dest.station.id, function (s) { return assign(s, { items: s.items.concat([hit.item]) }); });
  }

  function setPos(p, stationId, pos) {
    return updateStation(p, stationId, { pos: pos });
  }
  function clearPositions(p) {
    if (!route(p).some(function (r) { return r.station.pos; })) { return p; }
    var zones = p.zones.map(function (z) { return assign(z, { stations: z.stations.map(function (s) { return s.pos ? assign(s, { pos: null }) : s; }) }); });
    return stamp(p, { zones: zones });
  }
  /** Give every station its current auto-layout position so later edits never make the map jump. */
  function freezePositions(p) {
    var lay = layout(p);
    if (lay.mode === 'plan') { return p; }
    var zones = p.zones.map(function (z) {
      return assign(z, { stations: z.stations.map(function (s) { var at = lay.stations[s.id]; return s.pos || !at ? s : assign(s, { pos: position(at) }); }) });
    });
    return stamp(p, { zones: zones });
  }

  // ── templates and examples (seeds live in memory-palace-data.js) ─────────────────────────────────
  function templates() {
    var d = dataModule();
    return d && d.templates ? d.templates() : [];
  }
  function examples() {
    var d = dataModule();
    return d && d.examples ? d.examples() : [];
  }
  function example(id) {
    var d = dataModule();
    var seed = d && d.example ? d.example(id) : null;
    return seed ? fromSeed(seed) : null;
  }

  // ── layout: a tidy schematic map of the route (zones as areas, stations as numbered dots) ─────────
  var W = 1000, MARGIN = 24, HEAD = 36, ROW = 76, PAD = 18, MAX_STEP = 96, MIN_STEP = 64;

  function autoLayout(p) {
    var zones = p.zones, n = zones.length;
    var cols = n <= 1 ? 1 : (n <= 4 ? 2 : 3);
    var cellW = Math.floor((W - MARGIN * (cols + 1)) / cols);
    var innerW = cellW - PAD * 2;
    var perRowMax = Math.max(1, Math.floor(innerW / MIN_STEP));
    var info = zones.map(function (z) {
      var m = z.stations.length;
      var rows = Math.max(1, Math.ceil(m / perRowMax));
      var perRow = Math.max(1, Math.ceil(m / rows));
      return { perRow: perRow, rows: rows, h: HEAD + rows * ROW + PAD };
    });
    var out = { zones: [], stations: {}, height: 0 };
    var y = MARGIN;
    for (var start = 0, r = 0; start < n; start += cols, r++) {
      var idxs = [];
      for (var k = 0; k < cols && start + k < n; k++) { idxs.push(start + k); }
      var rowH = Math.max.apply(null, idxs.map(function (i) { return info[i].h; }));
      var dir = r % 2 === 0 ? 1 : -1;
      idxs.forEach(function (zi, kk) {
        var z = zones[zi], inf = info[zi];
        var colIdx = dir === 1 ? kk : (cols - 1 - kk);
        var zx = MARGIN + colIdx * (cellW + MARGIN);
        out.zones.push({ id: z.id, x: zx, y: y, w: cellW, h: rowH });
        var step = Math.min(MAX_STEP, innerW / inf.perRow);
        var x0 = zx + PAD + (innerW - step * inf.perRow) / 2;
        z.stations.forEach(function (s, i) {
          var row = Math.floor(i / inf.perRow), c = i % inf.perRow;
          var rowDir = row % 2 === 0 ? dir : -dir;
          var col = rowDir === 1 ? c : inf.perRow - 1 - c;
          out.stations[s.id] = { x: Math.round((x0 + step * (col + 0.5)) * 10) / 10, y: Math.round((y + HEAD + row * ROW + ROW / 2) * 10) / 10 };
        });
      });
      y += rowH + MARGIN;
    }
    // zones were pushed row by row, keep them in route order
    var order = {};
    zones.forEach(function (z, i) { order[z.id] = i; });
    out.zones.sort(function (a, b) { return order[a.id] - order[b.id]; });
    out.height = Math.max(240, Math.ceil(y));
    return out;
  }
  /** Areas drawn behind the dots when stations were placed by hand or on a floor plan: the padded box around each zone's stations. */
  function zoneBoxes(p, stations, height) {
    var boxes = [];
    p.zones.forEach(function (z) {
      var pts = z.stations.map(function (s) { return stations[s.id]; }).filter(Boolean);
      if (!pts.length) { return; }
      var x0 = Math.min.apply(null, pts.map(function (a) { return a.x; })), x1 = Math.max.apply(null, pts.map(function (a) { return a.x; }));
      var y0 = Math.min.apply(null, pts.map(function (a) { return a.y; })), y1 = Math.max.apply(null, pts.map(function (a) { return a.y; }));
      var bx = Math.max(0, x0 - 40), by = Math.max(0, y0 - 46);
      var bw = Math.min(W, x1 + 40) - bx, bh = Math.min(height, y1 + 34) - by;
      boxes.push({ id: z.id, x: Math.round(bx), y: Math.round(by), w: Math.round(Math.max(150, bw)), h: Math.round(Math.max(96, bh)) });
    });
    return boxes;
  }
  function layout(p) {
    var rt = route(p);
    var lay = { width: W, height: 0, mode: 'auto', zones: [], stations: {}, path: [], unplaced: [], plan: !!(p && p.plan) };
    if (p.plan) {
      lay.mode = 'plan';
      lay.height = Math.max(240, Math.round(W * (p.plan.h || 1) / (p.plan.w || 1)));
      rt.forEach(function (r) {
        var pos = r.station.pos;
        if (pos) { lay.stations[r.station.id] = { x: Math.min(W, pos.x), y: Math.min(lay.height, pos.y) }; lay.path.push(r.station.id); }
        else { lay.unplaced.push(r.station.id); }
      });
      lay.zones = zoneBoxes(p, lay.stations, lay.height);
      return lay;
    }
    var auto = autoLayout(p);
    var manual = rt.some(function (r) { return r.station.pos; });
    if (!manual) {
      lay.zones = auto.zones; lay.stations = auto.stations; lay.height = auto.height;
      rt.forEach(function (r) { lay.path.push(r.station.id); });
      return lay;
    }
    lay.mode = 'manual';
    var maxY = 0;
    rt.forEach(function (r) {
      var pos = r.station.pos || auto.stations[r.station.id] || { x: 60, y: 60 };
      lay.stations[r.station.id] = { x: Math.min(W, pos.x), y: pos.y };
      maxY = Math.max(maxY, pos.y);
      lay.path.push(r.station.id);
    });
    lay.height = Math.max(240, Math.ceil(maxY + 70));
    lay.zones = zoneBoxes(p, lay.stations, lay.height);
    return lay;
  }
  /** Where a new station goes: next to the previous one, away from the others. */
  function placeNear(lay, prevId) {
    var prev = prevId && lay.stations[prevId];
    if (!prev) { return { x: Math.round(lay.width / 2), y: Math.round(Math.max(90, lay.height / 2)) }; }
    var all = Object.keys(lay.stations).map(function (k) { return lay.stations[k]; });
    var cand = [{ x: prev.x + 86, y: prev.y }, { x: prev.x, y: prev.y + 80 }, { x: prev.x - 86, y: prev.y }, { x: prev.x, y: prev.y - 80 }, { x: prev.x + 86, y: prev.y + 80 }];
    for (var i = 0; i < cand.length; i++) {
      var c = cand[i];
      if (c.x < 30 || c.x > lay.width - 30 || c.y < 30 || c.y > lay.height - 20) { continue; }
      var free = all.every(function (a) { return Math.hypot(a.x - c.x, a.y - c.y) >= 46; });
      if (free) { return { x: Math.round(c.x), y: Math.round(c.y) }; }
    }
    return { x: Math.round(Math.min(lay.width - 30, prev.x + 24)), y: Math.round(Math.min(lay.height - 20, prev.y + 24)) };
  }
  function segCross(a, b, c, d) {
    function o(p, q, r) { return (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); }
    var d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }
  /** Things a hand-placed route should avoid: dots on top of each other, long jumps, crossings, turning back. */
  function routeIssues(p, lay) {
    lay = lay || layout(p);
    var out = [], pts = [];
    route(p).forEach(function (r) { var at = lay.stations[r.station.id]; if (at) { pts.push({ id: r.station.id, n: r.index, x: at.x, y: at.y }); } });
    var overlaps = 0, i, j;
    for (i = 0; i < pts.length && overlaps < 12; i++) {
      for (j = i + 1; j < pts.length && overlaps < 12; j++) {
        if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) < 26) { overlaps++; out.push({ type: 'overlap', ids: [pts[i].id, pts[j].id], text: 'Stations ' + pts[i].n + ' and ' + pts[j].n + ' sit on top of each other on the map.' }); }
      }
    }
    if (lay.mode === 'auto' || pts.length < 3) { return out; }
    var steps = [];
    for (i = 1; i < pts.length; i++) { steps.push(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y)); }
    var sorted = steps.slice().sort(function (a, b) { return a - b; });
    var median = sorted[Math.floor(sorted.length / 2)] || 0;
    var limit = Math.max(W * 0.4, median * 3.2);
    for (i = 0; i < steps.length; i++) {
      if (steps[i] > limit) { out.push({ type: 'jump', ids: [pts[i].id, pts[i + 1].id], text: 'A long jump from station ' + pts[i].n + ' to ' + pts[i + 1].n + ' — keep the route in small, natural steps.' }); }
    }
    for (i = 1; i < pts.length - 1; i++) {
      var ax = pts[i].x - pts[i - 1].x, ay = pts[i].y - pts[i - 1].y, bx = pts[i + 1].x - pts[i].x, by = pts[i + 1].y - pts[i].y;
      var la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
      if (la > 40 && lb > 40 && (ax * bx + ay * by) / (la * lb) < -0.85) { out.push({ type: 'turnback', ids: [pts[i].id], text: 'The route turns straight back on itself at station ' + pts[i].n + '.' }); }
    }
    if (pts.length <= 400) {
      var crossings = 0;
      for (i = 0; i < pts.length - 1 && crossings < 10; i++) {
        for (j = i + 2; j < pts.length - 1 && crossings < 10; j++) {
          if (segCross(pts[i], pts[i + 1], pts[j], pts[j + 1])) { crossings++; out.push({ type: 'cross', ids: [pts[i].id, pts[j].id], text: 'The route crosses itself between stations ' + pts[i].n + '–' + pts[i + 1].n + ' and ' + pts[j].n + '–' + pts[j + 1].n + '.' }); }
        }
      }
    }
    return out;
  }

  // ── export / import ─────────────────────────────────────────────────────────────────────────────
  function methodOf(id) { return METHODS.filter(function (m) { return m.id === id; })[0] || METHODS[0]; }
  function kindLabel(id) { var k = KINDS.filter(function (x) { return x.id === id; })[0]; return k ? k.label : 'Key point / concept'; }

  /** The palace as it is written to a file. pictures: false drops the floor plan, station photos and item photos and drawings (emoji and icons stay), progress: false the review schedule (and with it "retired" and the list of earlier uses, so a shared copy starts fresh). */
  function exportCopy(p, opts) {
    opts = opts || {};
    var q = assign(p, {});
    var mapStations = function (fn) { q.zones = q.zones.map(function (z) { return assign(z, { stations: z.stations.map(fn) }); }); };
    if (opts.pictures === false) {
      q.plan = null;
      mapStations(function (s) {
        var heavy = function (it) { return it.art && (it.art.kind === 'photo' || it.art.kind === 'svg'); };
        if (!s.photo && !s.items.some(heavy)) { return s; }
        return assign(s, { photo: null, items: s.items.map(function (it) { return heavy(it) ? assign(it, { art: null }) : it; }) });
      });
    }
    if (opts.progress === false) {
      q.stats = normStats(null); q.status = 'active'; q.retiredAt = ''; q.uses = [];
      mapStations(function (s) { return assign(s, { srs: newSrs() }); });
    }
    return q;
  }
  function toJSON(p, opts) { return JSON.stringify(exportCopy(p, opts), null, 2) + '\n'; }
  function toBundle(list, opts) {
    return JSON.stringify({ format: BUNDLE, v: VERSION, exportedAt: nowIso(), palaces: (list || []).map(function (p) { return exportCopy(p, opts); }) }, null, 2) + '\n';
  }
  /** Read a palace file (one palace or a bundle). Never throws: {palaces, notes, errors}. Every palace goes through normalize(). */
  function parseJSON(text) {
    var out = { palaces: [], notes: [], errors: [] };
    var data;
    try { data = JSON.parse(String(text == null ? '' : text).replace(/^\uFEFF/, '')); }
    catch (e) { out.errors.push('This is not valid JSON.'); return out; }
    var list;
    if (data && data.format === BUNDLE && Array.isArray(data.palaces)) { list = data.palaces; }
    else if (data && !Array.isArray(data) && typeof data === 'object' && (data.format === FORMAT || Array.isArray(data.zones))) { list = [data]; }
    else if (Array.isArray(data) && data.length && data.every(function (d) { return d && typeof d === 'object' && Array.isArray(d.zones); })) { list = data; }
    else { out.errors.push('This file is not a memory palace (it has no "' + FORMAT + '" marker and no zones).'); return out; }
    if (list.length > LIMITS.palaces) { out.notes.push('Only the first ' + LIMITS.palaces + ' of ' + list.length + ' palaces were read.'); list = list.slice(0, LIMITS.palaces); }
    list.forEach(function (raw) {
      var notes = [];
      var p = normalize(raw, { notes: notes });
      out.palaces.push(p);
      notes.forEach(function (n) { out.notes.push((list.length > 1 ? '"' + p.title + '": ' : '') + n); });
    });
    return out;
  }

  function mdEsc(s) { return clean(s).replace(/\\/g, '\\\\').replace(/\*/g, '\\*').replace(/\n/g, '<br>'); }
  function mdUnesc(s) { return String(s).replace(/<br\s*\/?>/gi, '\n').replace(/\\([\\*])/g, '$1'); }
  /** A readable study sheet that can be edited in any text editor and read back with fromMarkdown() (words only: no pictures, colours or progress). */
  function toMarkdown(p) {
    var s = stats(p), m = methodOf(p.method), L = [];
    L.push('# ' + oneLine(p.title), '');
    L.push('> ' + m.label + ' · ' + s.stations + ' stations · ' + s.items + ' items' + (trimLine(p.topic) ? '. Topic: ' + oneLine(p.topic) : ''), '');
    if (p.description) { L.push('*About:* ' + mdEsc(p.description), ''); }
    var n = 0;
    p.zones.forEach(function (z) {
      L.push('## ' + oneLine(z.name), '');
      if (z.notes) { L.push('*Notes:* ' + mdEsc(z.notes), ''); }
      z.stations.forEach(function (st) {
        n++;
        L.push('### ' + n + '. ' + oneLine(st.name), '');
        if (st.description) { L.push('*About:* ' + mdEsc(st.description), ''); }
        if (st.leadIn) { L.push('*Path:* ' + mdEsc(st.leadIn), ''); }
        st.items.forEach(function (it) {
          L.push('- **' + mdEsc(it.text) + '**' + (it.detail ? ' — ' + mdEsc(it.detail) : ''));
          if (it.image) { L.push('  - *Image:* ' + mdEsc(it.image)); }
          if (it.kind !== 'point') { L.push('  - *Type:* ' + it.kind); }
        });
        if (st.items.length) { L.push(''); }
      });
    });
    return L.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '') + '\n';
  }
  function labelled(l, name) { var m = new RegExp('^\\s*\\*' + name + ':\\*\\s*(.*)$').exec(l); return m ? m[1] : null; }
  function fromMarkdown(text, opts) {
    opts = opts || {};
    var seed = { title: '', method: 'real', topic: '', description: '', zones: [] };
    var zone = null, st = null, item = null, head = true, descLines = [];
    var ensureZone = function () { if (!zone) { zone = { name: 'Zone 1', notes: '', stations: [] }; seed.zones.push(zone); } };
    String(text == null ? '' : text).replace(/^\uFEFF/, '').split(/\r?\n/).forEach(function (raw) {
      var l = raw.replace(/\s+$/, '');
      var m;
      if (!l.trim()) { return; }
      if ((m = /^#\s+(.*)$/.exec(l)) && head) { if (!seed.title) { seed.title = trimLine(m[1]); } return; }
      if ((m = /^##\s+(.*)$/.exec(l))) { head = false; st = null; item = null; zone = { name: trimLine(m[1]), notes: '', stations: [] }; seed.zones.push(zone); return; }
      if ((m = /^###\s+(?:\d+\.\s*)?(.*)$/.exec(l))) { head = false; ensureZone(); item = null; st = { name: trimLine(m[1]), description: '', leadIn: '', items: [] }; zone.stations.push(st); return; }
      if (head) {
        if ((m = /^>\s*(.*)$/.exec(l))) {
          var q = /^(.*?)\s*·\s*\d+\s+stations?\s*·\s*\d+\s+items?(?:\.\s*Topic:\s*(.*))?$/.exec(m[1]);
          if (q) {
            var label = q[1].trim().toLowerCase();
            METHODS.forEach(function (x) { if (x.label.toLowerCase() === label) { seed.method = x.id; } });
            if (q[2]) { seed.topic = mdUnesc(q[2]); }
          }
          return;
        }
        var about = labelled(l, 'About');
        descLines.push(mdUnesc(about != null ? about : l));
        return;
      }
      if (!st) {
        var note = labelled(l, 'Notes');
        var noteText = mdUnesc(note != null ? note : l);
        zone.notes = zone.notes ? zone.notes + '\n' + noteText : noteText;
        return;
      }
      var path = labelled(l, 'Path');
      if (path != null) { st.leadIn = mdUnesc(path); return; }
      if ((m = /^\s+[-*]\s+\*?(Image|Type|Kind|Detail)\*?:\*?\s*(.*)$/i.exec(l)) && item) {
        var key = m[1].toLowerCase();
        if (key === 'image') { item.image = mdUnesc(m[2]); } else if (key === 'detail') { item.detail = mdUnesc(m[2]); } else { item.kind = m[2].trim().toLowerCase(); }
        return;
      }
      if ((m = /^[-*]\s+(.*)$/.exec(l))) {
        var b = /^\*\*((?:\\.|[^*\\])*)\*\*(?:\s+—\s+(.*))?$/.exec(m[1]);
        item = b ? { text: mdUnesc(b[1]), detail: b[2] ? mdUnesc(b[2]) : '', image: '', kind: 'point' } : { text: mdUnesc(m[1]), detail: '', image: '', kind: 'point' };
        st.items.push(item);
        return;
      }
      var aboutLine = labelled(l, 'About');
      var line = mdUnesc(aboutLine != null ? aboutLine : l);
      st.description = st.description ? st.description + '\n' + line : line;
    });
    seed.description = descLines.join('\n');
    if (!seed.title) { seed.title = trimLine(opts.title); }
    var notes = [];
    var p = normalize(seed, { notes: notes });
    p.id = uid('p');
    p.createdAt = p.updatedAt = nowIso();
    return { palace: p, notes: notes };
  }

  // CSV: one row per item (a station without items gets one row); formula-safe, Excel-friendly
  var CSV_HEAD = ['palace', 'zone', 'station_no', 'station', 'description', 'lead_in', 'item_no', 'kind', 'text', 'detail', 'image'];
  function csvCell(v) {
    var s = clean(v);
    if (/^[=+\-@\t\r]/.test(s)) { s = "'" + s; }
    return /[",\n\r;\t]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(p) {
    var rows = [CSV_HEAD.join(',')];
    route(p).forEach(function (r) {
      var base = [p.title, r.zone.name, r.index, r.station.name, r.station.description, r.station.leadIn];
      if (!r.station.items.length) { rows.push(base.concat(['', '', '', '', '']).map(csvCell).join(',')); return; }
      r.station.items.forEach(function (it, k) { rows.push(base.concat([k + 1, it.kind, it.text, it.detail, it.image]).map(csvCell).join(',')); });
    });
    return '\uFEFF' + rows.join('\r\n') + '\r\n';
  }
  function csvRows(text) {
    var t = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    var first = t.split(/\r?\n/)[0] || '';
    var delim = ',', best = 0;
    [',', ';', '\t'].forEach(function (d) { var c = first.split(d).length; if (c > best) { best = c; delim = d; } });
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < t.length; i++) {
      var ch = t.charAt(i);
      if (q) {
        if (ch === '"') { if (t.charAt(i + 1) === '"') { cell += '"'; i++; } else { q = false; } } else { cell += ch; }
      } else if (ch === '"' && cell === '') { q = true; }
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t.charAt(i + 1) === '\n') { i++; } row.push(cell); rows.push(row); row = []; cell = ''; }
      else { cell += ch; }
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ''; }); });
  }
  var CSV_ALIASES = {
    palace: ['palace', 'title', 'name'], zone: ['zone', 'room', 'area', 'group', 'section'], stationNo: ['station_no', 'no', 'number', '#', 'nr'],
    station: ['station', 'locus', 'location', 'place', 'spot'], description: ['description', 'desc', 'features', 'notes'], leadIn: ['lead_in', 'leadin', 'path', 'route'],
    kind: ['kind', 'type'], text: ['text', 'item', 'memory', 'fact', 'what', 'concept', 'term', 'front'], detail: ['detail', 'answer', 'meaning', 'definition', 'back'], image: ['image', 'picture', 'story', 'mnemonic']
  };
  function csvUnformula(s) { return /^'[=+\-@]/.test(s) ? s.slice(1) : s; }
  function fromCsv(text, opts) {
    opts = opts || {};
    var rows = csvRows(text);
    var notes = [];
    if (rows.length < 2) { return { palace: null, notes: notes, error: 'The file has no data rows.' }; }
    var head = rows[0].map(function (h) { return h.trim().toLowerCase().replace(/[\s-]+/g, '_'); });
    var col = {};
    Object.keys(CSV_ALIASES).forEach(function (k) {
      for (var i = 0; i < CSV_ALIASES[k].length; i++) { var at = head.indexOf(CSV_ALIASES[k][i]); if (at >= 0) { col[k] = at; return; } }
    });
    if (col.text == null && col.station == null) { return { palace: null, notes: notes, error: 'The header row needs a "station" or a "text" column.' }; }
    var get = function (r, k) { return col[k] == null ? '' : csvUnformula(r[col[k]] || ''); };
    var seed = { title: opts.title || '', method: 'real', topic: '', description: '', zones: [] };
    var zones = {}, stations = {};
    var simple = col.station == null;
    rows.slice(1).forEach(function (r, ri) {
      if (!seed.title && get(r, 'palace')) { seed.title = get(r, 'palace'); }
      var zn = get(r, 'zone') || (seed.zones.length ? seed.zones[seed.zones.length - 1].name : 'Zone 1');
      var z = zones[zn];
      if (!z) { z = zones[zn] = { name: zn, stations: [] }; seed.zones.push(z); }
      var key = simple ? 'row' + ri : zn + '|' + get(r, 'stationNo') + '|' + get(r, 'station');
      var st = stations[key];
      if (!st) { st = stations[key] = { name: simple ? '' : get(r, 'station'), description: get(r, 'description'), leadIn: get(r, 'leadIn'), items: [] }; z.stations.push(st); }
      var it = { kind: get(r, 'kind').toLowerCase(), text: get(r, 'text'), detail: get(r, 'detail'), image: get(r, 'image') };
      if (it.text || it.detail || it.image) { st.items.push(it); }
    });
    var p = normalize(seed, { notes: notes });
    p.id = uid('p');
    p.createdAt = p.updatedAt = nowIso();
    return { palace: p, notes: notes, error: '' };
  }

  function htmlEsc(s) { return clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  /** Anki "Notes in plain text": one note per item (front = where, back = what + your image), tagged with the palace name. */
  function toAnki(p) {
    var tag = trimLine(p.title).replace(/[\s,;]+/g, '_') || 'memory_palace';
    var L = ['#separator:tab', '#html:true', '#tags column:3'];
    var cell = function (s) { return s.replace(/[\t\r\n]+/g, ' '); };
    route(p).forEach(function (r) {
      r.station.items.forEach(function (it, k) {
        var many = r.station.items.length > 1 ? ' (item ' + (k + 1) + ' of ' + r.station.items.length + ')' : '';
        var front = htmlEsc(p.title) + ' · ' + htmlEsc(r.zone.name) + '<br>Station ' + r.index + ': ' + htmlEsc(r.station.name) + many + '<br><i>What did you place here?</i>';
        var back = '<b>' + htmlEsc(it.text) + '</b>' + (it.detail ? '<br>' + htmlEsc(it.detail).replace(/\n/g, '<br>') : '') + (it.image ? '<br><i>' + htmlEsc(it.image).replace(/\n/g, '<br>') + '</i>' : '');
        L.push(cell(front) + '\t' + cell(back) + '\t' + tag);
      });
    });
    return L.join('\n') + '\n';
  }

  // quick-add parsers: typed or pasted lines become stations / items
  function splitName(s) {
    var m = /^(.*?)\s(?:—|–|-|\||:)\s+(.*)$/.exec(s) || /^(.*?):\s+(.*)$/.exec(s);
    return m && m[1].trim() ? { head: m[1].trim(), tail: m[2].trim() } : { head: s.trim(), tail: '' };
  }
  function parseRouteLines(text) {
    var zones = [], cur = null;
    String(text == null ? '' : text).split(/\r?\n/).forEach(function (raw) {
      var l = clean(raw).trim(), m;
      if (!l) { return; }
      if ((m = /^#{1,3}\s+(.*)$/.exec(l)) || (m = /^(?:zone|room|area|floor)\s*[:\-–—]\s*(.+)$/i.exec(l)) || (!/^([-*•]|\d{1,3}[.)])\s/.test(l) && (m = /^([^:]{1,60}):$/.exec(l)))) {
        cur = { name: trimLine(m[1]), stations: [] };
        zones.push(cur);
        return;
      }
      var body = l.replace(/^(?:[-*•]|\d{1,3}[.)])\s+/, '');
      var parts = splitName(body);
      if (!cur) { cur = { name: 'Zone 1', stations: [] }; zones.push(cur); }
      if (parts.head) { cur.stations.push({ name: parts.head, description: parts.tail }); }
    });
    return zones.filter(function (z) { return z.stations.length; });
  }
  /** 2026-11-10, 10/11/2026, 11.10.2026: a four-digit year at one end and a plausible day and month. A version number such as 1.2.3 is not a date. */
  function dateLike(t) {
    var m = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/.exec(t);
    if (!m) { return false; }
    var a = +m[1], b = +m[2], c = +m[3];
    if (m[1].length === 4) { return b >= 1 && b <= 12 && c >= 1 && c <= 31; }
    if (m[3].length === 4) { return a >= 1 && a <= 31 && b >= 1 && b <= 31 && (a <= 12 || b <= 12); }
    return false;
  }
  function guessKind(text) {
    var t = text.trim();
    if (dateLike(t) || /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,4}/i.test(t) || /^\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(t)) { return 'date'; }
    if (/^[\d\s.,+\-–/()]+$/.test(t) && /\d/.test(t)) { return 'number'; }
    return 'point';
  }
  function parseItemLines(text) {
    var out = [];
    String(text == null ? '' : text).split(/\r?\n/).forEach(function (raw) {
      var l = clean(raw).trim();
      if (!l) { return; }
      var body = l.replace(/^(?:[-*•]|\d{1,3}[.)])\s+/, '');
      var m = /^(.*?)\t+(.*)$/.exec(body) || /^(.*?)\s(?:—|–|=>|->|→|=)\s+(.*)$/.exec(body) || /^(.*?):\s+(.*)$/.exec(body) || /^(.*?)\s-\s+(.*)$/.exec(body);
      var text0 = m && m[1].trim() ? m[1].trim() : body;
      out.push({ kind: guessKind(text0), text: text0, detail: m && m[1].trim() ? m[2].trim() : '', image: '' });
    });
    return out;
  }
  /** Put items onto the stations in route order. mode 'fill-empty' (stations without items) or 'fill-up' (top every station up to perStation);
   *  createStations adds "Station N" stations to the last zone for what is left. → {palace, placed, created, overflow}. */
  function distributeItems(p, items, opts) {
    opts = opts || {};
    var per = int(opts.perStation, 1, LIMITS.itemsPerStation, 1);
    var queue = (items || []).slice(), q = p, placed = 0, created = 0;
    route(p).forEach(function (r) {
      if (!queue.length) { return; }
      var room = opts.mode === 'fill-up' ? per - r.station.items.length : (r.station.items.length ? 0 : per);
      for (var k = 0; k < room && queue.length; k++) { var next = addItem(q, r.station.id, queue[0]); if (next === q) { return; } q = next; queue.shift(); placed++; }
    });
    if (queue.length && opts.createStations) {
      if (!q.zones.length) { q = addZone(q, { name: 'Zone 1' }); }
      var zoneId = q.zones[q.zones.length - 1].id;
      while (queue.length) {
        var sid = uid('s');
        var before = q;
        q = addStation(q, zoneId, { id: sid, name: 'Station ' + (route(q).length + 1) });
        if (q === before) { break; }
        created++;
        for (var j = 0; j < per && queue.length; j++) { var nx = addItem(q, sid, queue[0]); if (nx === q) { break; } q = nx; queue.shift(); placed++; }
      }
    }
    return { palace: q, placed: placed, created: created, overflow: queue.length };
  }
  function fileName(p, ext) {
    var base = trimLine(p && p.title ? p.title : '').replace(/[\\/:*?"<>|\u0000-\u001F]+/g, '_').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '');
    if (base.length > 80) { base = base.slice(0, 80).replace(/[. ]+$/, ''); } // cap-ok: file name length
    return (base || 'palace') + (ext === 'json' ? '.palace.json' : '.' + String(ext || 'json').replace(/^\./, ''));
  }

  return {
    __v: 1, FORMAT: FORMAT, BUNDLE: BUNDLE, VERSION: VERSION, METHODS: METHODS, KINDS: KINDS, COLORS: COLORS, COLOR_HEX: COLOR_HEX, ART_KINDS: ART_KINDS, LIMITS: LIMITS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS, GRADES: GRADES, CSV_HEAD: CSV_HEAD, normArt: normArt, svgOk: svgOk,
    uid: uid, setRandom: setRandom, setClock: setClock, nowIso: nowIso, methodOf: methodOf, kindLabel: kindLabel,
    create: create, fromSeed: fromSeed, normalize: normalize, clone: clone, newSrs: newSrs, normSrs: normSrs, normStats: normStats, normSettings: normSettings,
    templates: templates, examples: examples, example: example,
    route: route, find: find, numberOf: numberOf, itemsFlat: itemsFlat, stats: stats,
    updateMeta: updateMeta, updateSettings: updateSettings, setPlan: setPlan, retire: retire, unretire: unretire, reuse: reuse,
    addZone: addZone, updateZone: updateZone, removeZone: removeZone, moveZone: moveZone,
    addStation: addStation, updateStation: updateStation, removeStation: removeStation, moveStation: moveStation, moveStationBy: moveStationBy,
    addItem: addItem, updateItem: updateItem, removeItem: removeItem, moveItem: moveItem,
    setPos: setPos, clearPositions: clearPositions, freezePositions: freezePositions,
    layout: layout, placeNear: placeNear, routeIssues: routeIssues,
    exportCopy: exportCopy, toJSON: toJSON, toBundle: toBundle, parseJSON: parseJSON,
    toMarkdown: toMarkdown, fromMarkdown: fromMarkdown, toCsv: toCsv, fromCsv: fromCsv, toAnki: toAnki,
    parseRouteLines: parseRouteLines, parseItemLines: parseItemLines, distributeItems: distributeItems, fileName: fileName
  };
}));
