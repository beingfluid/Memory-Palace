/**
 * 🏛 Memory palace — coach (pure: no DOM, no network). Classic script (self.SNEPalaceCoach), also module.exports.
 * The local "teacher" of the method of loci. It looks at a palace the way a memory coach would and says what to improve:
 *   - checkImage / checkItem: is the picture vivid enough to survive a week? (action, senses, scale, feeling, the place, the item)
 *   - checkPalace: structure problems (too many items per station, generic or confusable names, rooms that are too big,
 *     items without pictures, duplicate pictures that will interfere with each other, long numbers that want the Major system …)
 *   - healthScore / nextSteps: one number and a short list of what to do next.
 *   - interference / reuseAdvice / retireAdvice: the life of a palace. Pictures from two palaces (or two topics on one route) compete, so
 *     the coach says where palaces overlap, whether the route is safe to give to new material, and when a palace can be retired.
 * Everything is a heuristic and works offline. The image checks know English words; for other scripts they only judge length and
 * say so (`supported: false`). The AI tasks (background/tasks/memory-palace-tasks.js) go further, but never replace this.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceCoach = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function loadModule(name, file) {
    var g = typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (g && g[name]) { return g[name]; }
    if (typeof require === 'function') { try { return require(file); } catch (e) { return null; } }
    return null;
  }
  function P() { var c = loadModule('SNEPalace', './memory-palace-core.js'); if (!c) { throw new Error('memory-palace-core.js is not loaded'); } return c; }
  function L() { return loadModule('SNEPalaceLearn', './memory-palace-learn.js'); }

  // ── word lists (English). A picture earns points for the things that make memories stick. ───────
  function lex(str) { var o = Object.create(null); str.split(/\s+/).forEach(function (w) { if (w) { o[w] = 1; } }); return o; }
  var ACTION = lex('crash crashes crashing smash smashes smashing explode explodes exploding exploded burst bursts bursting melt melts melting juggle juggles juggling ' +
    'climb climbs climbing dance dances dancing throw throws throwing spill spills spilling kick kicks kicking punch punches punching shatter shatters shattering ' +
    'fall falls falling jump jumps jumping swing swings swinging chase chases chasing grab grabs grabbing splash splashes splashing pour pours pouring ' +
    'squash squashes squashing bite bites biting dig digs digging swallow swallows swallowing sneeze sneezes sneezing sing sings singing fly flies flying ' +
    'run runs running slide slides sliding spin spins spinning roll rolls rolling hit hits hitting stomp stomps stomping rip rips ripping tear tears tearing ' +
    'drop drops dropping launch launches launching blow blows blowing break breaks breaking trip trips tripping wrestle wrestles wrestling hug hugs hugging ' +
    'kiss kisses kissing eat eats eating drink drinks drinking drag drags dragging push pushes pushing pull pulls pulling shake shakes shaking squeeze squeezes ' +
    'squeezing bounce bounces bouncing scream screams screaming roar roars roaring chew chews chewing pour spray sprays spraying tumble tumbles tumbling');
  var SENSE = lex('smell smells smelly stink stinks stinking stench scent perfume fragrance aroma reek sniff taste tastes tasty sweet sour bitter salty spicy ' +
    'sticky slimy greasy gooey squishy crunchy crunch crispy hot cold freezing icy burning boiling warm soft rough smooth silky prickly wet damp dripping slippery ' +
    'heavy loud louder deafening whisper whispering scream screaming roar roaring bang bangs buzz buzzing hum humming ring ringing squeak squeaking hiss hissing ' +
    'thunder echo music song singing shouting yelling tingle tingling fizzing sizzling');
  var SIZE = lex('giant huge enormous tiny massive gigantic towering microscopic colossal vast mighty miniature oversized immense titanic skyscraper');
  var EMOTION = lex('scared terrified afraid frightened laughing laugh laughs laughter crying cry cries sob sobbing disgusted disgusting joy joyful thrilled shocked ' +
    'shocking furious angry embarrassed embarrassing delighted proud ashamed nervous panicking panic excited horrified amazed amazing grinning giggling sad happy');
  var COLOUR = lex('red blue green yellow pink orange golden gold silver black white neon glowing glittering shiny sparkling rainbow crimson scarlet turquoise bright dazzling flashing');
  var ABSURD = lex('absurd ridiculous silly crazy impossible weird bizarre surreal outrageous comical hilarious funny wild upside-down talking levitating');
  var PERSONAL = lex('i me my mine we us our you your yourself');
  var ABSTRACT = lex('concept idea notion principle theory process procedure aspect factor element important essential key remember related regarding various certain general overall relevant significant');
  var LINK_PHRASES = ['sounds like', 'rhymes with', 'reminds me', 'stands for', 'looks like', 'shaped like', 'pun on', 'sounds the same'];
  var STOP = lex('the a an of in on at to my your our his her its is are was were and or for with from by this that it');
  var GENERIC_NAME = /^(?:station|place|spot|stop|point|location|room|item|step|loci|position|zone|area)\s*#?\s*\d*$/i;

  function tokens(text) { return String(text == null ? '' : text).toLowerCase().match(/[a-z\u00C0-\u024F0-9'’-]+/g) || []; }
  function stem(w) {
    w = w.replace(/['’]s$/, '');
    return w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? w.replace(/s$/, '') : w;
  }
  function contentWords(text) {
    return tokens(text).filter(function (w) { return !STOP[w] && w.length >= 3; }).map(stem);
  }
  function countIn(toks, set) {
    var n = 0, seen = Object.create(null);
    toks.forEach(function (t) { if (set[t] && !seen[t]) { seen[t] = 1; n++; } });
    return n;
  }
  function wordCount(text) { var t = String(text == null ? '' : text).trim(); return t ? t.split(/\s+/).length : 0; }
  function levelOf(score) { return score < 35 ? 'weak' : (score < 55 ? 'ok' : (score < 75 ? 'good' : 'great')); }

  /** How memorable is one picture? → {score 0–100, level, words, signals, tips[], good[], supported}. ctx: {item, station, kind}. */
  function checkImage(text, ctx) {
    ctx = ctx || {};
    var raw = String(text == null ? '' : text).trim();
    var out = { score: 0, level: 'empty', words: 0, signals: {}, tips: [], good: [], supported: true };
    if (!raw) { out.tips.push('Write one vivid picture for this item: what do you SEE it doing at this spot?'); return out; }
    var words = wordCount(raw), toks = tokens(raw);
    out.words = words;
    var latin = (raw.match(/[A-Za-z\u00C0-\u024F]/g) || []).length, other = (raw.match(/[\u0370-\uFFFF]/g) || []).length;
    out.supported = latin >= other;
    if (!out.supported) {
      out.score = Math.min(70, words * 5);
      out.level = levelOf(out.score);
      out.signals = { length: Math.min(25, words * 2) };
      if (words < 8) { out.tips.push('Too short to picture. Aim for 10–25 words.'); }
      out.tips.push('The coach reads English best. Check by hand: something moves, you can hear or smell it, it is bigger or sillier than real life, and it happens at this spot.');
      return out;
    }
    var sig = {};
    sig.length = Math.min(25, Math.round(words * 2.5));
    var strong = countIn(toks, ACTION) > 0;
    var weak = !strong && toks.some(function (w) { return w.length > 4 && /ing$/.test(w); });
    sig.action = strong ? 20 : (weak ? 10 : 0);
    var senses = countIn(toks, SENSE);
    sig.sense = Math.min(2, senses) * 7.5;
    var flavours = { size: countIn(toks, SIZE) > 0, emotion: countIn(toks, EMOTION) > 0, colour: countIn(toks, COLOUR) > 0, absurd: countIn(toks, ABSURD) > 0, personal: countIn(toks, PERSONAL) > 0 };
    var flavourCount = Object.keys(flavours).filter(function (k) { return flavours[k]; }).length;
    sig.flavour = flavourCount * 4;
    var imageWords = contentWords(raw), imageSet = Object.create(null);
    imageWords.forEach(function (w) { imageSet[w] = 1; });
    var stationWords = ctx.station && ctx.station.name ? contentWords(ctx.station.name) : [];
    var placeKnown = stationWords.length > 0;
    sig.place = placeKnown ? (stationWords.some(function (w) { return imageSet[w]; }) ? 10 : 0) : 5;
    var itemText = ctx.item && ctx.item.text ? ctx.item.text : '';
    var itemWords = contentWords(itemText);
    var lower = ' ' + raw.toLowerCase() + ' ';
    var linked = LINK_PHRASES.some(function (ph) { return lower.indexOf(' ' + ph + ' ') >= 0; });
    var itemKnown = itemWords.length > 0;
    sig.item = itemKnown ? (itemWords.some(function (w) { return imageSet[w]; }) ? 10 : (linked ? 7 : 0)) : 5;
    out.signals = sig;
    out.flavours = flavours;
    out.score = Math.min(100, Math.round(sig.length + sig.action + sig.sense + sig.flavour + sig.place + sig.item));
    out.level = levelOf(out.score);

    var abstractCount = countIn(toks, ABSTRACT);
    if (words < 6) { out.tips.push('Too short to picture. Aim for 10–25 words: who is doing what to the place?'); }
    if (itemKnown && sig.item === 0) { out.tips.push('Put the thing you need to remember INTO the picture, or something that sounds like it.'); }
    if (!sig.action) { out.tips.push('Make something happen. A moving, breaking or exploding picture sticks; a still one fades.'); }
    if (abstractCount >= 2 && !strong) { out.tips.push('Abstract words do not make pictures. Swap ideas and processes for something you could touch.'); }
    if (!sig.sense) { out.tips.push('Add a sense: a smell, a sound, a taste or a texture.'); }
    if (!flavours.size && !flavours.absurd) { out.tips.push('Exaggerate. Make it huge, tiny or ridiculous.'); }
    if (!flavours.emotion) { out.tips.push('Add a feeling. Disgust, laughter and fear all help.'); }
    if (placeKnown && sig.place === 0) { out.tips.push('Tie it to the place: let it use, break or climb the ' + ctx.station.name + '.'); }
    if (!flavours.personal) { out.tips.push('Put yourself in it ("you", "your") so it happens to YOU.'); }
    if (words > 45) { out.tips.push('Long stories blur. Keep one clear moment.'); }
    if (sig.action) { out.good.push(strong ? 'Something happens.' : 'There is movement.'); }
    if (senses) { out.good.push('It uses a sense.'); }
    if (flavours.size || flavours.absurd) { out.good.push('It is exaggerated.'); }
    if (flavours.emotion) { out.good.push('It has a feeling in it.'); }
    if (placeKnown && sig.place === 10) { out.good.push('It uses the place.'); }
    if (itemKnown && sig.item >= 7) { out.good.push('The item is in the picture.'); }
    out.tips = out.tips.slice(0, 4);
    return out;
  }

  /** The sort of thing an item is, guessed from its words (the builder offers it as a default; the person can change it). */
  function suggestKind(text) {
    var t = String(text == null ? '' : text).trim();
    if (!t) { return 'point'; }
    if (/^[\d\s.,:/+-]+$/.test(t) && /\d/.test(t)) { return /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(t) ? 'date' : 'number'; }
    if (/\b(?:1[0-9]{3}|20[0-9]{2})\b/.test(t) || /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b/i.test(t) || /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/.test(t)) { return 'date'; }
    if (/[=÷×∑√]/.test(t) || /\b(?:means|is defined as|stands for)\b/i.test(t)) { return 'definition'; }
    var parts = t.split(/\s+/);
    if (parts.length === 1) { return 'word'; }
    if (parts.length <= 3 && parts.every(function (w) { return /^[A-ZÀ-Ý][a-zà-ÿ'’-]+$/.test(w); })) { return 'name'; }
    return 'point';
  }

  /** One item: its picture plus item-level advice (long text, long numbers). → checkImage's result with extra `itemTips`. */
  function checkItem(item, station) {
    item = item || {};
    var res = checkImage(item.image, { item: item, station: station });
    var tips = [], text = String(item.text == null ? '' : item.text).trim();
    if (wordCount(text) > 14) { tips.push('This item is long. Split it into smaller pieces, one picture each, or keep only the key words.'); }
    if (/\d{5,}/.test(text.replace(/[\s.,-]/g, '')) || (item.kind === 'number' && /\d{4,}/.test(text))) { tips.push('Long numbers stick better as pictures. The Major system turns digits into words you can see.'); }
    res.itemTips = tips;
    return res;
  }

  function stemKey(name) {
    return contentWords(name).sort().join(' ');
  }
  function jaccard(a, b) {
    var sa = Object.create(null), sb = Object.create(null), inter = 0, uni = 0;
    a.forEach(function (w) { sa[w] = 1; });
    b.forEach(function (w) { sb[w] = 1; });
    Object.keys(sa).forEach(function (w) { uni++; if (sb[w]) { inter++; } });
    Object.keys(sb).forEach(function (w) { if (!sa[w]) { uni++; } });
    return uni ? inter / uni : 0;
  }

  /** Problems and suggestions for a whole palace. → {issues:[{id,type,severity,text,fix?,action?,stationIds?,itemIds?,zoneIds?}], counts:{error,warn,info}} */
  function checkPalace(p) {
    var C = P(), issues = [], n = 0;
    function add(type, severity, text, extra) {
      n++;
      var o = { id: 'i' + n, type: type, severity: severity, text: text };
      if (extra) { Object.keys(extra).forEach(function (k) { o[k] = extra[k]; }); }
      issues.push(o);
    }
    function finish() {
      var rank = { error: 0, warn: 1, info: 2 };
      issues.sort(function (a, b) { return rank[a.severity] - rank[b.severity] || (a.id < b.id ? -1 : 1); });
      var counts = { error: 0, warn: 0, info: 0 };
      issues.forEach(function (i) { counts[i.severity]++; });
      return { issues: issues, counts: counts };
    }
    var rt = C.route(p), st = C.stats(p), max = p.settings.maxPerStation;
    if (!rt.length) {
      add('no-stations', 'error', 'The palace has no stations yet. Add the places you will walk through, in order.', { action: 'add-stations' });
      return finish();
    }
    if (!st.items) { add('no-items', 'error', 'Nothing is placed yet. Put what you want to remember at the stations.', { action: 'add-items' }); }
    if (rt.length < 3) { add('few-stations', 'info', 'A route with fewer than 3 stations is more of a list. Add stations as you add items.', { action: 'add-stations' }); }

    // names
    var realNames = p.method !== 'peg';
    var generic = rt.filter(function (r) { return !r.station.name.trim() || (realNames && GENERIC_NAME.test(r.station.name.trim())); });
    if (generic.length) {
      add('generic-name', 'warn', generic.length + ' station' + (generic.length === 1 ? ' has' : 's have') + ' no real name. Name each one after what you actually see there ("Coat rack", not "Station 3").',
        { stationIds: generic.map(function (r) { return r.station.id; }), action: 'rename-stations' });
    }
    var byKey = Object.create(null);
    rt.forEach(function (r) {
      var key = stemKey(r.station.name);
      if (!key) { return; }
      (byKey[key] = byKey[key] || []).push(r);
    });
    Object.keys(byKey).forEach(function (key) {
      var group = byKey[key];
      if (group.length < 2) { return; }
      add('duplicate-name', 'warn', 'Stations ' + group.map(function (r) { return r.index; }).join(', ') + ' are all called "' + group[0].station.name.trim() + '". Two places that sound alike get swapped in your head.',
        { stationIds: group.map(function (r) { return r.station.id; }), action: 'rename-stations' });
    });

    // load per station
    var crowded = rt.filter(function (r) { return r.station.items.length > max; });
    if (crowded.length) {
      add('crowded', 'warn', crowded.length + ' station' + (crowded.length === 1 ? ' holds' : 's hold') + ' more than ' + max + ' items. Too many pictures at one spot blur together. Add a station or move some.',
        { stationIds: crowded.map(function (r) { return r.station.id; }), action: 'spread-items' });
    }
    var withItems = rt.filter(function (r) { return r.station.items.length; });
    if (withItems.length && st.items / withItems.length > 2.2) {
      add('dense', 'info', 'You average ' + (Math.round(st.items / withItems.length * 10) / 10) + ' items per station. One or two per station is the most reliable.');
    }
    var empty = rt.filter(function (r) { return !r.station.items.length; });
    if (empty.length && st.items) {
      add('empty-stations', empty.length * 2 > rt.length ? 'warn' : 'info', empty.length + ' of ' + rt.length + ' stations are empty. Fill them or remove them so the walk stays tight.',
        { stationIds: empty.map(function (r) { return r.station.id; }), action: 'fill-or-remove' });
    }
    var undescribed = rt.filter(function (r) { return !r.station.description.trim() && !r.station.photo; });
    if (undescribed.length && rt.length >= 3) {
      add('no-description', 'info', undescribed.length + ' station' + (undescribed.length === 1 ? ' has' : 's have') + ' no description. One line about what the place looks like makes it easier to picture.',
        { stationIds: undescribed.map(function (r) { return r.station.id; }), action: 'describe' });
    }

    // zones
    p.zones.forEach(function (z) {
      if (z.stations.length > 12) {
        add('zone-big', 'warn', '"' + z.name + '" has ' + z.stations.length + ' stations. Rooms of 5–10 are easier to hold in mind: split it.', { zoneIds: [z.id], action: 'split-zone' });
      } else if (!z.stations.length) {
        add('zone-empty', 'info', '"' + z.name + '" has no stations. Add some or delete it.', { zoneIds: [z.id] });
      }
    });

    // pictures
    var flat = C.itemsFlat(p), noImage = [], weak = [], long = [], numbers = [], texts = Object.create(null), images = Object.create(null);
    flat.forEach(function (f) {
      var it = f.item, text = it.text.trim();
      if (!text) { return; }
      if (!it.image.trim()) { noImage.push(it.id); } else {
        var chk = checkImage(it.image, { item: it, station: f.station });
        if (chk.supported && chk.score < 35) { weak.push(it.id); }
        var ik = it.image.trim().toLowerCase().replace(/\s+/g, ' ');
        (images[ik] = images[ik] || []).push(it.id);
      }
      if (wordCount(text) > 18) { long.push(it.id); }
      if (it.kind === 'number' || /^\d{4,}$/.test(text.replace(/[\s.,-]/g, ''))) { numbers.push(it.id); }
      var tk = text.toLowerCase().replace(/\s+/g, ' ');
      (texts[tk] = texts[tk] || []).push(it.id);
    });
    if (noImage.length) {
      add('no-image', 'warn', noImage.length + ' item' + (noImage.length === 1 ? ' has' : 's have') + ' no picture. The picture is what you actually remember, so write one for each.', { itemIds: noImage, action: 'write-images' });
    }
    if (weak.length) {
      add('weak-image', 'info', weak.length + ' picture' + (weak.length === 1 ? ' is' : 's are') + ' too plain to last. Add movement, a smell or a sound, and make it bigger or sillier.', { itemIds: weak, action: 'improve-images' });
    }
    if (long.length) {
      add('long-item', 'info', long.length + ' item' + (long.length === 1 ? ' is' : 's are') + ' long. Cut ' + (long.length === 1 ? 'it' : 'them') + ' down to the key words, or split into several items.', { itemIds: long, action: 'chunk' });
    }
    if (numbers.length) {
      add('numbers', 'info', numbers.length + ' number item' + (numbers.length === 1 ? '' : 's') + ': the Major system turns digits into words, so a number becomes a picture.', { itemIds: numbers, action: 'use-major' });
    }
    Object.keys(texts).forEach(function (k) {
      if (texts[k].length > 1) { add('duplicate-item', 'warn', 'The item "' + k + '" appears ' + texts[k].length + ' times. Repeats make two places compete for the same memory.', { itemIds: texts[k] }); }
    });
    Object.keys(images).forEach(function (k) {
      if (images[k].length > 1) { add('duplicate-image', 'warn', 'The same picture is used ' + images[k].length + ' times. Give each item its own.', { itemIds: images[k] }); }
    });
    var imgList = [];
    flat.forEach(function (f) { if (f.item.image.trim()) { imgList.push({ id: f.item.id, words: contentWords(f.item.image) }); } });
    if (imgList.length >= 2 && imgList.length <= 300) {
      var near = [];
      for (var a = 0; a < imgList.length && near.length < 5; a++) {
        for (var b = a + 1; b < imgList.length && near.length < 5; b++) {
          if (imgList[a].words.length >= 6 && imgList[b].words.length >= 6 && jaccard(imgList[a].words, imgList[b].words) >= 0.8) { near.push([imgList[a].id, imgList[b].id]); }
        }
      }
      var exact = Object.keys(images).filter(function (k) { return images[k].length > 1; });
      var nearOnly = near.filter(function (pair) {
        return !exact.some(function (k) { return images[k].indexOf(pair[0]) >= 0 && images[k].indexOf(pair[1]) >= 0; });
      });
      if (nearOnly.length) {
        var ids = [];
        nearOnly.forEach(function (pair) { pair.forEach(function (id) { if (ids.indexOf(id) < 0) { ids.push(id); } }); });
        add('similar-images', 'info', 'Some pictures are almost the same. Make each one clearly different so they do not blend.', { itemIds: ids });
      }
    }

    // the map
    C.routeIssues(p).forEach(function (r) { add('route-' + r.type, r.type === 'overlap' ? 'info' : 'warn', r.text, { stationIds: r.ids, action: 'tidy-map' }); });
    if (p.method === 'route') {
      var noLead = rt.filter(function (r, i) { return i > 0 && !r.station.leadIn.trim(); });
      if (noLead.length > rt.length / 2) {
        add('no-lead-in', 'info', 'On a route, add a short lead-in to each station ("turn left", "cross the bridge") so the walk in your head never jumps.', { action: 'add-lead-ins' });
      }
    }
    return finish();
  }

  function sum(list) { return list.reduce(function (a, b) { return a + b; }, 0); }
  /** One number for the palace. → {score 0–100, label, parts:{structure 0–30, images 0–30, coverage 0–20, review 0–20}, pending, focus[]} */
  function healthScore(p, ms) {
    var C = P(), st = C.stats(p), res = checkPalace(p);
    var parts = { structure: 0, images: 0, coverage: 0, review: 0 };
    var out = { score: 0, label: 'Empty', parts: parts, pending: false, focus: [], counts: res.counts };
    if (!st.stations) { out.focus = res.issues.slice(0, 3); return out; }
    var penalty = 0;
    res.issues.forEach(function (i) { penalty += i.severity === 'error' ? 12 : (i.severity === 'warn' ? 4 : 0.75); });
    parts.structure = Math.max(0, Math.round((30 - penalty) * 10) / 10);
    var scores = [];
    C.itemsFlat(p).forEach(function (f) {
      if (!f.item.text.trim()) { return; }
      var c = f.item.image.trim() ? checkImage(f.item.image, { item: f.item, station: f.station }) : null;
      scores.push(c ? (c.supported ? c.score : Math.max(c.score, 50)) : 0);
    });
    parts.images = scores.length ? Math.round(sum(scores) / scores.length / 100 * 30 * 10) / 10 : 0;
    parts.coverage = st.stations ? Math.round(st.filled / st.stations * 20 * 10) / 10 : 0;
    var learn = L(), reviewed = 0;
    C.route(p).forEach(function (r) { if (r.station.srs.reps > 0) { reviewed++; } });
    if (learn && reviewed && ms != null) { parts.review = Math.round(learn.mastery(p, ms).palace / 100 * 20 * 10) / 10; }
    else { out.pending = true; }
    out.score = Math.max(0, Math.min(100, Math.round(parts.structure + parts.images + parts.coverage + parts.review)));
    out.label = out.score < 40 ? 'Needs work' : (out.score < 60 ? 'Getting there' : (out.score < 80 ? 'Solid' : 'Excellent'));
    out.focus = res.issues.filter(function (i) { return i.severity !== 'info'; }).slice(0, 3);
    return out;
  }

  /** What to do next, most useful first (at most 4). → [{id, title, text, action}] */
  function nextSteps(p, ms) {
    var C = P(), learn = L(), st = C.stats(p), steps = [];
    function add(id, title, text, action) { steps.push({ id: id, title: title, text: text, action: action }); }
    if (p.status === 'retired') {
      add('retired', 'This palace is retired', 'It no longer asks for reviews. Bring it back if you need the material again.', 'unretire');
      add('reuse', 'Reuse the route', 'Give the places to new material. The old items are cleared so old and new pictures never fight.', 'reuse');
      return steps;
    }
    if (!st.stations) { add('build', 'Place your first stations', 'Walk through a place you know in your mind and write down 5–10 spots in the order you pass them.', 'build'); return steps; }
    if (!st.items) { add('items', 'Place something at each station', 'Add the first items. One or two per station is plenty.', 'build'); return steps; }
    var rt = C.route(p);
    var noImage = C.itemsFlat(p).filter(function (f) { return f.item.text.trim() && !f.item.image.trim(); }).length;
    if (noImage) { add('images', 'Write a picture for ' + noImage + ' item' + (noImage === 1 ? '' : 's'), 'The picture is what you will actually recall. Make it big, moving and a little silly.', 'images'); }
    if (st.empty && st.empty * 2 > st.stations) { add('fill', 'Fill the empty stations', st.empty + ' of ' + st.stations + ' stations have nothing yet.', 'build'); }
    var walked = p.stats.walks > 0;
    if (!walked && !noImage) { add('walk', 'Take your first walk', 'Walk the route once slowly. Feel the place, see each picture, and add a smell or a sound.', 'walk'); }
    if (learn && ms != null) {
      var c = learn.counts(p, ms);
      if (c.due > 0) { add('review', 'Review ' + c.due + ' station' + (c.due === 1 ? '' : 's'), 'These are due. A short recall now keeps them from fading.', 'review'); }
      else if (walked && c.new > 0) { add('recall', 'Test yourself on ' + c.new + ' new station' + (c.new === 1 ? '' : 's'), 'Try recalling before you look: retrieval is what builds memory.', 'review'); }
      var last = p.stats.lastSession ? Date.parse(p.stats.lastSession) : 0;
      if (walked && !c.due && last && ms - last > 3 * 86400000) { add('again', 'Walk it again', 'It has been a few days. A second walk is where the memory sets.', 'walk'); }
      if (walked && !c.due && !steps.length && learn.mastery(p, ms).palace < 100) { add('backwards', 'Try walking it backwards', 'Backwards is the hardest test of a route. If you can do it, the palace is yours.', 'recall'); }
    }
    var health = checkPalace(p);
    var crowded = health.issues.filter(function (i) { return i.type === 'crowded' || i.type === 'zone-big'; });
    if (crowded.length && steps.length < 4) { add('tidy', 'Tidy the structure', crowded[0].text, 'fix'); }
    if (learn && ms != null && steps.length < 4) {
      var ra = retireAdvice(p, ms);
      if (ra.suggest) { add('retire', 'Retire this palace?', ra.text, 'retire'); }
    }
    if (!steps.length) { add('done', 'You are on track', 'Nothing is due. Come back tomorrow, or build another palace for a new subject.', 'new'); }
    return steps.slice(0, 4);
  }

  // ── the life of a palace: interference, reuse, retirement ─────────────────────────────────────────
  var RETIRE_STAGE = 6; // the 60-day rung of the review ladder: the next review is months away
  function placeKeys(p) {
    var C = P(), map = Object.create(null);
    C.route(p).forEach(function (r) {
      var name = r.station.name.trim();
      if (!r.station.items.length || !name || GENERIC_NAME.test(name)) { return; }
      var key = stemKey(name);
      if (key && !map[key]) { map[key] = name; }
    });
    return map;
  }
  function itemKeys(p) {
    var C = P(), map = Object.create(null);
    C.itemsFlat(p).forEach(function (f) {
      var key = f.item.text.toLowerCase().replace(/\s+/g, ' ').trim();
      if (key.length >= 3 && !map[key]) { map[key] = f.item.text.trim(); }
    });
    return map;
  }
  /**
   * Where this palace competes with the others you keep. Pictures fight when two palaces hold the same places, the same facts or the
   * same subject. `others` = [{id, title, status, palace}]; retired palaces no longer compete and are ignored.
   * → [{id, type route-overlap|shared-items|same-topic, severity, text, withId, withTitle, count, examples[]}]
   */
  function interference(p, others) {
    var out = [], n = 0;
    if (!p || p.status === 'retired') { return out; }
    var mine = placeKeys(p), myItems = itemKeys(p), myTopic = String(p.topic || '').toLowerCase().replace(/\s+/g, ' ').trim();
    var myCount = Object.keys(mine).length;
    (others || []).forEach(function (o) {
      var q = o && o.palace;
      if (!q || o.id === p.id || q.id === p.id || o.status === 'retired' || q.status === 'retired') { return; }
      var title = String(o.title || q.title || 'another palace');
      var theirs = placeKeys(q), shared = Object.keys(mine).filter(function (k) { return theirs[k]; });
      var small = Math.min(myCount, Object.keys(theirs).length);
      if (shared.length >= 3 && small && shared.length / small >= 0.4) {
        n++;
        out.push({ id: 'x' + n, type: 'route-overlap', severity: 'warn', withId: o.id, withTitle: title, count: shared.length,
          examples: shared.slice(0, 4).map(function (k) { return mine[k]; }),
          text: 'This palace and \u201c' + title + '\u201d use ' + shared.length + ' places with the same names. Pictures from both compete there. Keep one palace per subject: retire the old one, reuse its route once you know it, or rename the places so each one is clearly its own.' });
      }
      var theirItems = itemKeys(q), twice = Object.keys(myItems).filter(function (k) { return theirItems[k]; });
      if (twice.length >= 2) {
        n++;
        out.push({ id: 'x' + n, type: 'shared-items', severity: twice.length >= 3 ? 'warn' : 'info', withId: o.id, withTitle: title, count: twice.length,
          examples: twice.slice(0, 4).map(function (k) { return myItems[k]; }),
          text: twice.length + ' items are stored both here and in \u201c' + title + '\u201d. Keep each fact in one palace: when it sits in two, the old picture and the new one fight.' });
      }
      var theirTopic = String(q.topic || '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (myTopic && theirTopic && myTopic === theirTopic) {
        n++;
        out.push({ id: 'x' + n, type: 'same-topic', severity: 'info', withId: o.id, withTitle: title, count: 0, examples: [],
          text: 'Both this palace and \u201c' + title + '\u201d are for \u201c' + p.topic.trim() + '\u201d. Two palaces for one subject double the work and the confusion: merge them, or give each its own part of the subject.' });
      }
    });
    return out;
  }
  /**
   * Is the route safe to give to new material? Reusing clears the items, so material that is still being learned would be lost.
   * → {stations, items, atRisk (stations not yet in long-term memory), due, safe, headline, tips[]}
   */
  function reuseAdvice(p, ms) {
    var C = P(), learn = L(), st = C.stats(p);
    var out = { stations: st.stations, items: st.items, atRisk: 0, due: 0, safe: true, headline: '', tips: [] };
    if (!st.items) { out.headline = 'Nothing is stored on this route, so it is free for new material.'; return out; }
    var withItems = C.route(p).filter(function (r) { return r.station.items.length; });
    withItems.forEach(function (r) { if (!r.station.srs || r.station.srs.stage < RETIRE_STAGE || !r.station.srs.reps) { out.atRisk++; } });
    if (learn && ms != null) { out.due = learn.counts(p, ms).due; }
    out.safe = out.atRisk === 0;
    out.headline = out.safe
      ? 'Everything here has reached the 60-day rung of the review ladder. It is in long-term memory, so the route is safe to reuse.'
      : out.atRisk + ' of ' + withItems.length + (withItems.length === 1 ? ' station still carries' : ' stations still carry') + ' material that is not yet in long-term memory' + (out.due ? ' (' + out.due + ' due now)' : '') + '. Reusing the route clears it. Finish learning first, or keep a retired copy as an archive.';
    out.tips = [
      'Keep an archive copy (retired) if you may need the old material again.',
      'Make the new pictures clearly different from the old ones: other colours, other senses, other characters, so the old pictures do not bleed in.',
      'Review the new material early and often during the first weeks.'
    ];
    return out;
  }
  /** Can this palace be retired? When every station with items has reached the 60-day rung and nothing is due, the material is long-term. */
  function retireAdvice(p, ms) {
    var C = P(), learn = L(), out = { suggest: false, stations: 0, text: '' };
    if (!p || p.status === 'retired') { return out; }
    var withItems = C.route(p).filter(function (r) { return r.station.items.length; });
    out.stations = withItems.length;
    if (withItems.length < 3) { return out; }
    var all = withItems.every(function (r) { return r.station.srs && r.station.srs.reps > 0 && r.station.srs.stage >= RETIRE_STAGE; });
    var due = learn && ms != null ? learn.counts(p, ms).due : 0;
    if (all && !due) {
      out.suggest = true;
      out.text = 'Every station has reached the 60-day rung: the next reviews are months away. Retire the palace to stop the reminders, or reuse the route for new material. It stays here either way.';
    }
    return out;
  }

  var STARTERS = [
    'You open the {place} and a gigantic {item} bursts out, roaring. You can smell it from here.',
    'A tiny army of {item} marches across the {place}, singing at the top of its voice, and you laugh out loud.',
    'The {place} melts into a huge, sticky pile of {item} that clings to your shoes with a loud squelch.',
    '{item} is juggling flaming torches in front of the {place} and the heat makes you sweat.',
    'A giant {item} smashes through the {place}, and the crash is so loud your ears ring.',
    'You slip on a slimy {item} at the {place} and slide all the way down, screaming.'
  ];
  /** Three editable starting points for a picture (templates, not AI): nudges the person toward action, scale and feeling. */
  function imageStarters(item, station, rng) {
    var r = typeof rng === 'function' ? rng : Math.random;
    var itemName = item && item.text && item.text.trim() ? item.text.trim() : 'the thing',
      place = station && station.name && station.name.trim() ? station.name.trim() : 'spot';
    var pool = STARTERS.slice(), out = [];
    while (out.length < 3 && pool.length) {
      var i = Math.floor(r() * pool.length);
      out.push(pool.splice(i, 1)[0].replace(/\{item\}/g, itemName).replace(/\{place\}/g, place));
    }
    return out;
  }

  return {
    __v: 1, checkImage: checkImage, checkItem: checkItem, checkPalace: checkPalace, healthScore: healthScore, nextSteps: nextSteps,
    interference: interference, reuseAdvice: reuseAdvice, retireAdvice: retireAdvice, RETIRE_STAGE: RETIRE_STAGE,
    suggestKind: suggestKind, imageStarters: imageStarters, levelOf: levelOf, wordCount: wordCount, contentWords: contentWords
  };
}));
