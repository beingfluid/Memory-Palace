/**
 * 🏛 Memory palace — pictures for items (pure: no DOM, no network). Classic script (self.SNEPalaceArt), also module.exports.
 * An item keeps its words and its vivid sentence; `art` adds a picture the eye can hold: an icon (Lucide, by name), an emoji, a photo
 * or a small drawing (SVG, for example from the AI sketch). The model of an art object lives in memory-palace-core.js (SNEPalace.normArt);
 * this file makes art objects, picks emoji / icon suggestions from an item's words and turns art into SVG markup and data URLs for the
 * places that cannot draw an icon by themselves (an <img> tile, the print sheet, a diagram, the Whiteboard video).
 *   make(kind, value, color) / fromEmoji / fromIcon / fromPhoto / fromSvg   build a valid art object or null
 *   suggestEmoji(text) / suggestIcons(text, lucide) / suggest(item, o)      local suggestions (no AI)
 *   tileSvg(art, o) / dataUrl(art, o) / hex(color) / label(art)            drawing and describing
 *   autoPrompt(station) / stationPrompt(station) / PROMPT_STYLE            the text to give an image model for a station's picture (no AI, nothing is sent)
 *   EMOJI (grouped for a picker), COLORS
 * Icons need the Lucide data (self.SNELucide, libs/lucide/icons.js) and the icon helper (self.SNEPresenterIcons); the page loads both
 * only when an icon is first drawn, so every function takes them as o.lucide / o.icons and works without (an icon then has no picture).
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceArt = api; }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function core() {
    var g = typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (g && g.SNEPalace) { return g.SNEPalace; }
    if (typeof require === 'function') { try { return require('./memory-palace-core.js'); } catch (e) { return null; } }
    return null;
  }
  function C() { var c = core(); if (!c) { throw new Error('memory-palace-core.js is not loaded'); } return c; }
  function globals() { return typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : {}); }

  var COLORS = ['pink', 'blue', 'green', 'amber', 'teal', 'orange', 'red', 'slate'];
  var EMOJI_FONTS = '\'Segoe UI Emoji\', \'Apple Color Emoji\', \'Noto Color Emoji\', sans-serif';

  /** Emoji for a picker, by theme (space separated, no duplicates). */
  var EMOJI = [
    { id: 'animals', label: 'Animals', list: '🐱 🐶 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🦆 🦉 🦇 🐺 🐴 🦄 🐝 🦋 🐌 🐢 🐍 🐙 🦀 🐬 🐳 🦈 🐘 🦒 🦘 🐊' },
    { id: 'food', label: 'Food and drink', list: '🍎 🍌 🍇 🍓 🍒 🍋 🍉 🥑 🥕 🌽 🍄 🍕 🍔 🍟 🌭 🥪 🌮 🍣 🍜 🍩 🍪 🎂 🍫 🍿 ☕ 🍵 🥛 🍷 🍺 🧀 🥚 🥖' },
    { id: 'nature', label: 'Nature and weather', list: '🌳 🌴 🌵 🌹 🌻 🍀 🌍 🌙 ⭐ ☀️ ⛅ 🌧️ ⛈️ ❄️ 🌈 🔥 💧 🌊 🌋 ⚡ 🌪️ ⛰️ 🏖️ 🪨' },
    { id: 'objects', label: 'Objects and tools', list: '🔑 🔒 💡 📦 🎁 📱 💻 🖥️ ⌚ 📷 🎧 🎤 📚 📖 ✏️ 📌 📎 ✂️ 🔧 🔨 ⚙️ 🧲 🔭 🔬 💊 🧪 🪙 💰 🕯️ 🧭 🗝️ 🪑 🛏️' },
    { id: 'places', label: 'Places and travel', list: '🏠 🏫 🏥 🏦 🏰 ⛪ 🕌 🗼 🌉 🚪 🪟 🚗 🚌 🚆 ✈️ 🚀 🚢 🚲 ⛵ 🛶 🎡 🏟️ ⛺ 🗺️' },
    { id: 'people', label: 'People and feelings', list: '😀 😂 😍 😎 🤔 😱 😴 🤯 😡 🥶 🤮 👑 🧙 🥷 👮 👷 🧑‍🚀 🧑‍🍳 🧑‍⚕️ 🦸 🧛 🧟 👻 🤖 👽 🎅 🧜' },
    { id: 'body', label: 'Body and signs', list: '👁️ 👂 👃 👄 🦷 🧠 🫀 🦴 💪 👍 👎 ✌️ 🤝 🙏 👆 👉 🖐️ 🦶 👣 ❤️ 💔 💀' },
    { id: 'symbols', label: 'Symbols and sport', list: '✅ ❌ ❗ ❓ ➕ ➖ ➗ ✖️ ♻️ ⚠️ 🚫 🔔 🏁 🚩 🎯 🏆 🥇 ⚽ 🏀 🎾 🎲 ♟️ 🎵 🎬 🎨 🎭' }
  ].map(function (g) { return { id: g.id, label: g.label, list: g.list.split(' ') }; });

  /** Words that have an obvious emoji (lower case; a plural is tried without its "s" / "es"). */
  var KEYWORDS = {
    cat: '🐱', dog: '🐶', mouse: '🐭', rabbit: '🐰', fox: '🦊', bear: '🐻', panda: '🐼', tiger: '🐯', lion: '🦁', cow: '🐮', pig: '🐷', frog: '🐸', monkey: '🐵', chicken: '🐔',
    penguin: '🐧', bird: '🐦', duck: '🦆', owl: '🦉', bat: '🦇', wolf: '🐺', horse: '🐴', unicorn: '🦄', bee: '🐝', butterfly: '🦋', snail: '🐌', turtle: '🐢', snake: '🐍',
    octopus: '🐙', crab: '🦀', dolphin: '🐬', whale: '🐳', shark: '🦈', elephant: '🐘', giraffe: '🦒', crocodile: '🐊', fish: '🐟', spider: '🕷️', ant: '🐜', dragon: '🐉',
    apple: '🍎', banana: '🍌', grape: '🍇', strawberry: '🍓', cherry: '🍒', lemon: '🍋', melon: '🍉', avocado: '🥑', carrot: '🥕', corn: '🌽', mushroom: '🍄', pizza: '🍕',
    burger: '🍔', fries: '🍟', sandwich: '🥪', taco: '🌮', sushi: '🍣', noodle: '🍜', donut: '🍩', cookie: '🍪', cake: '🎂', chocolate: '🍫', coffee: '☕', tea: '🍵',
    milk: '🥛', wine: '🍷', beer: '🍺', cheese: '🧀', egg: '🥚', bread: '🥖',
    tree: '🌳', palm: '🌴', cactus: '🌵', rose: '🌹', flower: '🌻', clover: '🍀', earth: '🌍', world: '🌍', moon: '🌙', star: '⭐', sun: '☀️', cloud: '⛅', rain: '🌧️',
    storm: '⛈️', snow: '❄️', rainbow: '🌈', fire: '🔥', flame: '🔥', water: '💧', drop: '💧', wave: '🌊', ocean: '🌊', volcano: '🌋', lightning: '⚡', electric: '⚡', mountain: '⛰️',
    beach: '🏖️', rock: '🪨', stone: '🪨',
    key: '🔑', lock: '🔒', bulb: '💡', idea: '💡', box: '📦', package: '📦', gift: '🎁', phone: '📱', laptop: '💻', computer: '🖥️', watch: '⌚', camera: '📷', headphone: '🎧',
    microphone: '🎤', book: '📚', pencil: '✏️', pin: '📌', clip: '📎', scissors: '✂️', wrench: '🔧', hammer: '🔨', gear: '⚙️', magnet: '🧲', telescope: '🔭',
    microscope: '🔬', pill: '💊', medicine: '💊', money: '💰', coin: '🪙', candle: '🕯️', compass: '🧭', chair: '🪑', bed: '🛏️', door: '🚪', window: '🪟', bell: '🔔',
    house: '🏠', home: '🏠', school: '🏫', hospital: '🏥', bank: '🏦', castle: '🏰', church: '⛪', tower: '🗼', bridge: '🌉', car: '🚗', bus: '🚌', train: '🚆',
    plane: '✈️', airplane: '✈️', rocket: '🚀', ship: '🚢', bike: '🚲', bicycle: '🚲', boat: '⛵', map: '🗺️', tent: '⛺',
    king: '👑', queen: '👑', crown: '👑', wizard: '🧙', ninja: '🥷', police: '👮', worker: '👷', astronaut: '🧑‍🚀', chef: '🧑‍🍳', doctor: '🧑‍⚕️', hero: '🦸', vampire: '🧛', zombie: '🧟',
    ghost: '👻', robot: '🤖', alien: '👽', mermaid: '🧜',
    eye: '👁️', ear: '👂', nose: '👃', mouth: '👄', tooth: '🦷', brain: '🧠', heart: '❤️', bone: '🦴', muscle: '💪', hand: '🖐️', foot: '🦶', skull: '💀',
    trophy: '🏆', medal: '🥇', goal: '🎯', target: '🎯', flag: '🚩', ball: '⚽', football: '⚽', basketball: '🏀', tennis: '🎾', dice: '🎲', chess: '♟️', music: '🎵', film: '🎬',
    paint: '🎨', theatre: '🎭', warning: '⚠️', recycle: '♻️'
  };
  var STOP = {};
  ('a an and are as at be but by for from has have he her his in is it its of on or she that the their them they this to was we were what when where which who with you your ' +
    'into onto over under out up down off about after before between through during while than then there here very just also not no yes can will would should could may might must ' +
    'one two three four five six seven eight nine ten each every some any all both more most other such only own same so too').split(' ').forEach(function (w) { STOP[w] = true; });

  function wordsOf(text) {
    var seen = {}, out = [];
    String(text == null ? '' : text).toLowerCase().replace(/[^a-z\u00c0-\u024f\s-]/g, ' ').split(/[\s-]+/).forEach(function (w) {
      if (w.length < 3 || STOP[w] || seen[w]) { return; }
      seen[w] = true; out.push(w);
    });
    return out;
  }
  function stems(w) {
    var out = [w];
    if (/ies$/.test(w) && w.length > 4) { out.push(w.slice(0, -3) + 'y'); }
    if (/es$/.test(w) && w.length > 4) { out.push(w.slice(0, -2)); }
    if (/s$/.test(w) && w.length > 3) { out.push(w.slice(0, -1)); }
    if (/ing$/.test(w) && w.length > 5) { out.push(w.slice(0, -3)); }
    return out;
  }

  // ── making art ──────────────────────────────────────────────────────────────────────────────────
  function make(kind, value, color) {
    var c = C();
    if (kind === 'icon') { return c.normArt({ kind: 'icon', name: value, color: color }); }
    if (kind === 'emoji') { return c.normArt({ kind: 'emoji', emoji: value, color: color }); }
    if (kind === 'photo') { return c.normArt({ kind: 'photo', data: value }); }
    if (kind === 'svg') { return c.normArt({ kind: 'svg', data: value }); }
    return null;
  }
  function fromEmoji(emoji, color) { return make('emoji', emoji, color); }
  function fromIcon(name, color) { return make('icon', name, color); }
  function fromPhoto(data) { return make('photo', data); }
  function fromSvg(svg) { return make('svg', svg); }
  /** The same art in another colour (icons and emoji only; a photo or a drawing keeps its own colours). */
  function recolor(art, color) {
    if (!art || (art.kind !== 'icon' && art.kind !== 'emoji')) { return art || null; }
    return C().normArt(Object.assign({}, art, { color: color }));
  }

  // ── suggestions ─────────────────────────────────────────────────────────────────────────────────
  /** Emoji that fit the words of a text (best first, at most `limit`). */
  function suggestEmoji(text, limit) {
    var out = [], seen = {}, n = limit > 0 ? limit : 6;
    wordsOf(text).forEach(function (w) {
      stems(w).some(function (s) {
        var e = Object.prototype.hasOwnProperty.call(KEYWORDS, s) ? KEYWORDS[s] : '';
        if (e && !seen[e]) { seen[e] = true; out.push(e); return true; }
        return !!e;
      });
    });
    return out.slice(0, n);
  }
  /** Lucide icon names that fit the words of a text. lucide = self.SNELucide data; icons = self.SNEPresenterIcons (both needed). */
  function suggestIcons(text, lucide, icons, limit) {
    var g = globals(), L = lucide || g.SNELucide, I = icons || g.SNEPresenterIcons, n = limit > 0 ? limit : 6;
    if (!L || !L.icons || !I || !I.search) { return []; }
    var out = [], seen = {};
    wordsOf(text).forEach(function (w) {
      if (out.length >= n) { return; }
      var hits = I.search(L, w, 3);
      hits.forEach(function (h) { if (!seen[h] && out.length < n) { seen[h] = true; out.push(h); } });
    });
    return out;
  }
  /** Art candidates for an item: emoji from its cue first, then from its picture sentence, then icons. [{kind, emoji | name, color}] */
  function suggest(item, o) {
    o = o || {};
    var color = COLORS.indexOf(o.color) >= 0 ? o.color : 'pink', limit = o.limit > 0 ? o.limit : 8, out = [], seen = {};
    var cue = [item && item.text, item && item.detail].filter(Boolean).join(' ');
    var scene = item && item.image ? item.image : '';
    suggestEmoji(cue, limit).concat(suggestEmoji(scene, limit)).forEach(function (e) {
      if (!seen[e] && out.length < limit) { seen[e] = true; out.push({ kind: 'emoji', emoji: e, color: color }); }
    });
    suggestIcons(cue + ' ' + scene, o.lucide, o.icons, limit).forEach(function (nm) {
      if (out.length < limit) { out.push({ kind: 'icon', name: nm, color: color }); }
    });
    return out;
  }

  // ── drawing ─────────────────────────────────────────────────────────────────────────────────────
  function hex(color) { var h = C().COLOR_HEX; return h[color] || h.pink; }
  /** A short description for a label or a tooltip. */
  function label(art) {
    if (!art) { return ''; }
    if (art.kind === 'icon') { return 'icon: ' + String(art.name).replace(/-/g, ' '); }
    if (art.kind === 'emoji') { return 'emoji ' + art.emoji; }
    return art.kind === 'photo' ? 'photo' : 'drawing';
  }
  /**
   * The picture as SVG markup in a 96 × 96 tile (a soft rounded square in the art's colour). An icon needs o.lucide + o.icons;
   * a drawing is returned as it is; a photo has no SVG (null).
   */
  function tileSvg(art, o) {
    o = o || {};
    if (!art) { return ''; }
    var g = globals(), size = o.size > 0 ? Math.round(o.size) : 96;
    if (art.kind === 'svg') { return art.data; }
    if (art.kind !== 'icon' && art.kind !== 'emoji') { return ''; }
    var col = hex(art.color), head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="' + size + '" height="' + size + '">' +
      '<rect width="96" height="96" rx="20" fill="' + col + '" fill-opacity="0.14"/>';
    if (art.kind === 'emoji') {
      return head + '<text x="48" y="52" font-size="54" text-anchor="middle" dominant-baseline="central" font-family="' + EMOJI_FONTS.replace(/'/g, '&apos;') + '">' + art.emoji + '</text></svg>';
    }
    var L = o.lucide || g.SNELucide, I = o.icons || g.SNEPresenterIcons;
    if (!L || !I || !I.svg) { return ''; }
    var inner = I.svg(L, art.name, { color: col, size: 56, stroke: 2 });
    if (!inner) { return ''; }
    return head + inner.replace(/^<svg /, '<svg x="20" y="20" ') + '</svg>';
  }
  /** An image address for the art: a photo as it is, anything else as an SVG data URL ('' when it cannot be drawn yet). */
  function dataUrl(art, o) {
    if (!art) { return ''; }
    if (art.kind === 'photo') { return art.data; }
    var svg = tileSvg(art, o);
    return svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '';
  }
  /** The art of an item, or null (items made before pictures existed have none). */
  function of(item) { return item && item.art ? item.art : null; }
  /** How many items of a station / a palace have art. */
  function count(p) {
    var n = 0, c = core();
    if (!c || !p) { return 0; }
    c.itemsFlat(p).forEach(function (f) { if (f.item.art) { n++; } });
    return n;
  }

  // ── a prompt for an image model ─────────────────────────────────────────────────────────────────
  /** The style line of every automatic prompt (the stored Ambedkar prompts start with the same words). */
  var PROMPT_STYLE = 'Style: vivid storybook illustration with bold colours, a widescreen landscape scene with one clear focal point, no watermark. Stylised characters, never a portrait or likeness of a real person.';
  function flat(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
  function stop(v) { return flat(v).replace(/[.!?\u2026]+$/, ''); }
  function sentence(v) { var s = stop(v); return s ? s + '.' : ''; }
  /** What one item adds to the picture: its vivid image, else a plain picture of its words. */
  function sceneOf(item) {
    var img = sentence(item && item.image);
    if (img) { return img; }
    var text = stop(item && item.text), detail = stop(item && item.detail);
    return text ? 'A vivid, funny picture that stands for: ' + text + (detail ? ' (' + detail + ')' : '') + '.' : '';
  }
  /**
   * The prompt the page writes from a station when none is saved: a style line, the place, one scene per item and a lettering rule.
   * Plain text with one part per line. The station and its items are not changed; nothing is sent anywhere.
   */
  function autoPrompt(station) {
    var s = station || {}, lines = [PROMPT_STYLE];
    var place = [sentence(s.name), sentence(s.description)].filter(Boolean).join(' ');
    if (place) { lines.push('Place: ' + place); }
    var scenes = (Array.isArray(s.items) ? s.items : []).map(sceneOf).filter(Boolean);
    if (!scenes.length) { lines.push('Scene: just the place itself, shown clearly with its own details.'); }
    else if (scenes.length === 1) { lines.push('Scene: ' + scenes[0]); }
    else {
      scenes.forEach(function (t, i) { lines.push('Scene ' + (i + 1) + ': ' + t); });
      lines.push('Show every scene together in one picture.');
    }
    if (/\byou(r|rs|rself)?\b/i.test(scenes.join(' '))) { lines.push('Show the viewer as one small stylised person wherever a scene says you.'); }
    lines.push('Lettering: only words named in the scenes, spelled exactly. No numbers.');
    return lines.join('\n');
  }
  /** The prompt to show for a station: the one saved with it, else the automatic one. {text, stored}. */
  function stationPrompt(station) {
    var saved = station && typeof station.imagePrompt === 'string' ? station.imagePrompt : '';
    return flat(saved) ? { text: saved, stored: true } : { text: autoPrompt(station), stored: false };
  }

  return {
    __v: 1, EMOJI: EMOJI, KEYWORDS: KEYWORDS, COLORS: COLORS, PROMPT_STYLE: PROMPT_STYLE,
    make: make, fromEmoji: fromEmoji, fromIcon: fromIcon, fromPhoto: fromPhoto, fromSvg: fromSvg, recolor: recolor,
    suggestEmoji: suggestEmoji, suggestIcons: suggestIcons, suggest: suggest,
    hex: hex, label: label, tileSvg: tileSvg, dataUrl: dataUrl, of: of, count: count, wordsOf: wordsOf,
    autoPrompt: autoPrompt, stationPrompt: stationPrompt
  };
}));
