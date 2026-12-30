/**
 * 🔊 Read aloud (TTS) — the shared engine (SNETTS). Classic script for pages and content scripts; the pure parts are
 * also module.exports (tests). Built for the YouTube transcript (Marathi first), usable anywhere.
 *
 * CONTRACT
 *   SNETTS.engines() → Promise<[{id, label, available, voices:[{id, name, lang, local}], needsConsent, note}]>
 *       id: 'offline-model' (MMS-TTS on this device, libs/tts/<model>/) | 'local' (speechSynthesis, localService)
 *           | 'provider' (the user's AI provider: OpenAI / Gemini speech, through the service worker)
 *           | 'browser-online' (speechSynthesis network voices: the text goes to the browser vendor)
 *   SNETTS.pick(lang, prefs, engines) → {engine, voice, lang, needsConsent, consentKey, hindiFallback, reason, alternatives}
 *       Pure. Order: offline-model (installed, has the language) → local voice of the language → provider →
 *       browser-online voice of the language. 'mr': Gemini / Vertex AI speech → Edge online Marathi →
 *       OpenAI speech → Marathi voices, then (prefs.allowHindiFallback, default on) a Hindi voice (offline, local, online;
 *       hindiFallback: true). An engine without a voice of the language is never picked (it would speak nothing); null =
 *       nothing can speak it → SNETTS.noVoiceMessage(lang, prefs) is shown instead of silence. prefs.engine (not 'auto') puts that engine first. A candidate that needs a consent the
 *       user hasn't given is still returned (needsConsent: true, consentKey) so the UI can ask; nothing is spoken
 *       through it until SNETTS.consent(key) was called.
 *   SNETTS.split(text, lang, {max}) → [{text, start, end}]   sentence chunks with char offsets into text.
 *       Breaks at । ॥ . ? ! … and newlines; a chunk longer than max (default 400) is cut at the last space / comma
 *       before max — never inside a word (a single word longer than max stays whole).
 *   SNETTS.speak({text | segments:[{text, start?, end?}], lang, engine?, voice?, rate, pitch, volume,
 *                 voiceLang?, onChunk(i, info), onVoice(choice), onEnd(), onError(err), onState(state)})
 *       voiceLang = the voice's language when it differs from the text's (the Hindi fallback for Marathi). A
 *       speechSynthesis engine with no voice of that language fails with err.noVoice (never silence).
 *       → controller {pause(), resume(), stop(), seekChunk(i), setRate(r), state, chunks, index}
 *       info = {index, total, text, charStart, charEnd, segment, start, end} (start / end = the segment's own times).
 *       engine / voice default to pick(lang, prefs). local / browser-online use speechSynthesis (one utterance per
 *       chunk ≤ 220 chars, keep-alive against Chrome's ~15 s cut-off); provider / offline-model synthesize through the
 *       service worker (SNE_TTS_SYNTH, cached there in IndexedDB sne-tts-cache), 2 chunks ahead, played in order.
 *   SNETTS.synthesize(text, {lang, engine, voice}) → Promise<{blob, mime}>   provider / offline-model only (downloads)
 *   SNETTS.prefs.get() → Promise<prefs>; SNETTS.prefs.set(patch) → Promise<prefs>; SNETTS.consent(key) → Promise<prefs>
 *       chrome.storage.local sne_tts_prefs {engine: 'auto'|id, voices: {lang: voiceId}, rate, rates: {lang | 'voice:<id>':
 *       rate}, pitch, volume, allowHindiFallback, consentOnline, consentProvider}
 *   Speed: 0.5–3× in 0.05 steps (RATE_MIN / RATE_MAX / RATE_STEP), per voice, else per language, else global
 *       (SNETTS.rateFor(prefs, lang, voiceId)). speechSynthesis gets it natively (rate + pitch); provider / on-device
 *       audio is played faster with preservesPitch (pitch applies to speechSynthesis voices only).
 *   SNETTS.mixDucking(videoEl, on, level?) — lower a video's own volume while speaking (dub mode), restore after.
 *
 * Nothing here calls the network itself: speechSynthesis is the browser's, provider / offline go through the service
 * worker (background/tts-bg.js), which calls only the configured AI provider (Leak Guard redact applies there).
 */
(function (root) {
  'use strict';
  if (root && root.SNETTS && root.SNETTS.__v) { return; }

  var PREFS_KEY = 'sne_tts_prefs';
  var DEFAULT_PREFS = { engine: 'auto', voices: {}, rate: 1, pitch: 1, volume: 1, allowHindiFallback: true, consentOnline: false, consentProvider: false };
  var ENGINE_IDS = ['offline-model', 'local', 'provider', 'browser-online'];
  var LABELS = {
    'offline-model': 'On this device (model)',
    local: 'Browser voice on this device',
    provider: 'Your AI provider (Gemini / Vertex AI / OpenAI speech)',
    'browser-online': 'Browser online voice'
  };
  var CONSENT = { provider: 'consentProvider', 'browser-online': 'consentOnline' };
  var LANG_NAMES = { mr: 'Marathi', hi: 'Hindi', en: 'English', de: 'German', gu: 'Gujarati', ta: 'Tamil', te: 'Telugu', kn: 'Kannada',
    bn: 'Bengali', fr: 'French', es: 'Spanish', it: 'Italian', pt: 'Portuguese', nl: 'Dutch', ja: 'Japanese', zh: 'Chinese' };
  var RATE_MIN = 0.5, RATE_MAX = 3, RATE_STEP = 0.05;
  var LOCAL_MAX = 220;     // speechSynthesis chunk size (long utterances get cut by Chrome)
  var PROVIDER_MAX = 400;  // provider request size
  var PREFETCH = 2;

  // ═════════════ pure helpers ═════════════
  function str(v) { return v == null ? '' : String(v); }
  function baseLang(l) { return str(l).toLowerCase().replace('_', '-').split('-')[0]; }
  function langName(l) { return LANG_NAMES[baseLang(l)] || l || ''; }
  function clamp(n, lo, hi, d) { n = Number(n); return isFinite(n) && n !== null && String(n) !== '' ? Math.max(lo, Math.min(hi, n)) : d; }
  /** Speed 0.5–3× rounded to 0.05; d when not a number. */
  function clampRate(r, d) {
    var n = clamp(r, RATE_MIN, RATE_MAX, NaN);
    if (!isFinite(n)) { return d; }
    return Math.round(n / RATE_STEP) * RATE_STEP > RATE_MAX ? RATE_MAX : Number((Math.round(n / RATE_STEP) * RATE_STEP).toFixed(2));
  }

  /** prefs → a complete prefs object (unknown keys dropped, numbers clamped). */
  function normalizePrefs(p) {
    p = p && typeof p === 'object' ? p : {};
    var out = {
      engine: ENGINE_IDS.indexOf(p.engine) >= 0 ? p.engine : 'auto',
      voices: {},
      rate: clampRate(p.rate, 1),
      rates: {},
      pitch: clamp(p.pitch, 0.5, 2, 1),
      volume: clamp(p.volume, 0, 1, 1),
      allowHindiFallback: p.allowHindiFallback !== false,   // default on (user decision): Marathi falls back to a Hindi voice
      consentOnline: p.consentOnline === true,
      consentProvider: p.consentProvider === true
    };
    if (p.rates && typeof p.rates === 'object') {
      Object.keys(p.rates).forEach(function (k) {
        var r = clampRate(p.rates[k], NaN);
        if ((/^[a-z]{2,3}$/.test(k) || /^voice:.{1,200}$/.test(k)) && isFinite(r)) { out.rates[k] = r; }
      });
    }
    if (p.voices && typeof p.voices === 'object') {
      Object.keys(p.voices).forEach(function (k) { if (/^[a-z]{2,3}$/.test(k) && typeof p.voices[k] === 'string') { out.voices[k] = p.voices[k].slice(0, 200); } });
    }
    return out;
  }

  /** The speed for this voice / language: rates['voice:<id>'] → rates[lang] → rate. */
  function rateFor(prefs, lang, voiceId) {
    prefs = normalizePrefs(prefs);
    var v = voiceId && prefs.rates['voice:' + voiceId];
    if (v) { return v; }
    var l = prefs.rates[baseLang(lang)];
    return l || prefs.rate;
  }

  // ═════════════ text normalisation (what the voice should say) ═════════════
  // Version: part of every cache key, so a change here never replays audio made from the old text.
  var NORM_V = 1;
  var MR_0_99 = ('शून्य एक दोन तीन चार पाच सहा सात आठ नऊ दहा अकरा बारा तेरा चौदा पंधरा सोळा सतरा अठरा एकोणीस वीस ' +
    'एकवीस बावीस तेवीस चोवीस पंचवीस सव्वीस सत्तावीस अठ्ठावीस एकोणतीस तीस एकतीस बत्तीस तेहेतीस चौतीस पस्तीस छत्तीस सदतीस अडतीस एकोणचाळीस चाळीस ' +
    'एक्केचाळीस बेचाळीस त्रेचाळीस चव्वेचाळीस पंचेचाळीस सेहेचाळीस सत्तेचाळीस अठ्ठेचाळीस एकोणपन्नास पन्नास एक्कावन्न बावन्न त्रेपन्न चोपन्न पंचावन्न छप्पन्न सत्तावन्न अठ्ठावन्न एकोणसाठ साठ ' +
    'एकसष्ट बासष्ट त्रेसष्ट चौसष्ट पासष्ट सहासष्ट सदुसष्ट अडुसष्ट एकोणसत्तर सत्तर एकाहत्तर बाहत्तर त्र्याहत्तर चौऱ्याहत्तर पंच्याहत्तर शहात्तर सत्याहत्तर अठ्ठ्याहत्तर एकोणऐंशी ऐंशी ' +
    'एक्याऐंशी ब्याऐंशी त्र्याऐंशी चौऱ्याऐंशी पंच्याऐंशी शहाऐंशी सत्त्याऐंशी अठ्ठ्याऐंशी एकोणनव्वद नव्वद एक्याण्णव ब्याण्णव त्र्याण्णव चौऱ्याण्णव पंच्याण्णव शहाण्णव सत्त्याण्णव अठ्ठ्याण्णव नव्व्याण्णव').split(' ');
  var HI_0_99 = ('शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस ' +
    'इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस ' +
    'इकतालीस बयालीस तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ ' +
    'इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी ' +
    'इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');
  var NUM_WORDS = {
    mr: { small: MR_0_99, hundred: 'शंभर', hundreds: function (h) { return h === 1 ? 'एकशे' : MR_0_99[h] + 'शे'; }, thousand: 'हजार', lakh: 'लाख', crore: 'कोटी',
      point: 'पूर्णांक', minus: 'उणे', percent: 'टक्के', rupees: 'रुपये', paise: 'पैसे', oclock: 'वाजता', past: 'वाजून', minutes: 'मिनिटे', link: 'दुवा', email: 'ईमेल पत्ता' },
    hi: { small: HI_0_99, hundred: 'सौ', hundreds: function (h) { return HI_0_99[h] + ' सौ'; }, thousand: 'हज़ार', lakh: 'लाख', crore: 'करोड़',
      point: 'दशमलव', minus: 'ऋण', percent: 'प्रतिशत', rupees: 'रुपये', paise: 'पैसे', oclock: 'बजे', past: 'बजकर', minutes: 'मिनट', link: 'लिंक', email: 'ईमेल पता' }
  };
  var MONTHS = {
    mr: ['जानेवारी', 'फेब्रुवारी', 'मार्च', 'एप्रिल', 'मे', 'जून', 'जुलै', 'ऑगस्ट', 'सप्टेंबर', 'ऑक्टोबर', 'नोव्हेंबर', 'डिसेंबर'],
    hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
    en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  };
  var LETTERS = {
    mr: { A: 'ए', B: 'बी', C: 'सी', D: 'डी', E: 'ई', F: 'एफ', G: 'जी', H: 'एच', I: 'आय', J: 'जे', K: 'के', L: 'एल', M: 'एम', N: 'एन', O: 'ओ',
      P: 'पी', Q: 'क्यू', R: 'आर', S: 'एस', T: 'टी', U: 'यू', V: 'व्ही', W: 'डब्ल्यू', X: 'एक्स', Y: 'वाय', Z: 'झेड' },
    hi: { A: 'ए', B: 'बी', C: 'सी', D: 'डी', E: 'ई', F: 'एफ', G: 'जी', H: 'एच', I: 'आई', J: 'जे', K: 'के', L: 'एल', M: 'एम', N: 'एन', O: 'ओ',
      P: 'पी', Q: 'क्यू', R: 'आर', S: 'एस', T: 'टी', U: 'यू', V: 'वी', W: 'डब्ल्यू', X: 'एक्स', Y: 'वाई', Z: 'ज़ेड' }
  };
  // ordinals written as digits + suffix (१ला, 2री, ३रे, 4था, ५वा …)
  var MR_ORD = { 1: ['पहिला', 'पहिली', 'पहिले'], 2: ['दुसरा', 'दुसरी', 'दुसरे'], 3: ['तिसरा', 'तिसरी', 'तिसरे'], 4: ['चौथा', 'चौथी', 'चौथे'] };

  function devToAscii(s) { return str(s).replace(/[०-९]/g, function (d) { return String(d.charCodeAt(0) - 0x966); }); }
  /** Integer (0 ≤ n < 10^12) → words in Indian grouping (hazar / lakh / crore). lang 'mr' | 'hi'. */
  function numberWords(n, lang) {
    var W = NUM_WORDS[lang] || NUM_WORDS.mr;
    n = Math.floor(Math.abs(Number(n)));
    if (!isFinite(n)) { return ''; }
    if (n < 100) { return W.small[n]; }
    var parts = [];
    var crore = Math.floor(n / 10000000); n %= 10000000;
    var lakh = Math.floor(n / 100000); n %= 100000;
    var thousand = Math.floor(n / 1000); n %= 1000;
    var hundred = Math.floor(n / 100); n %= 100;
    if (crore) { parts.push(numberWords(crore, lang) + ' ' + W.crore); }
    if (lakh) { parts.push(W.small[lakh] + ' ' + W.lakh); }
    if (thousand) { parts.push(W.small[thousand] + ' ' + W.thousand); }
    if (hundred) { parts.push(n === 0 && hundred === 1 && lang === 'mr' ? W.hundred : W.hundreds(hundred)); }
    if (n) { parts.push(W.small[n]); }
    return parts.join(' ');
  }
  /** "3.25" → "तीन पूर्णांक दोन पाच" (digits after the point one by one). */
  function decimalWords(intPart, frac, lang) {
    var W = NUM_WORDS[lang] || NUM_WORDS.mr;
    return numberWords(intPart, lang) + ' ' + W.point + ' ' + frac.split('').map(function (d) { return W.small[Number(d)]; }).join(' ');
  }
  function spellAcronym(s, lang) {
    var L = LETTERS[lang];
    return L ? s.split('').map(function (c) { return L[c] || c; }).join(' ') : s.split('').join(' ');
  }
  var KEEP_ACRONYMS = /^(OK|TV)$/;    // read as words by voices anyway
  /**
   * Text → what the voice should say. Pure. 'mr' / 'hi': digits (incl. Devanagari) → number words (Indian grouping,
   * decimals, negatives), times, dates, %, ₹ / Rs amounts, ordinals (mr), acronyms spelled out; all languages:
   * [m:ss] markers, emoji, URLs / e-mails (→ "link" / "e-mail address" words), repeated punctuation.
   */
  function normalize(text, lang) {
    var l = baseLang(lang) || 'en', W = NUM_WORDS[l], s = str(text);
    // timestamps and transcript markers, emoji, invisible marks
    s = s.replace(/\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]/g, ' ')
      .replace(/(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|️|‍)/gu, '')
      .replace(/[​⁠﻿]/g, '');
    s = s.replace(/\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+/gi, ' ' + (W ? W.link : 'link') + ' ');
    s = s.replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ' + (W ? W.email : 'e-mail address') + ' ');
    // repeated punctuation: "!!!" → "!", "???" → "?", "...." → "…", "--" → "–"
    s = s.replace(/([!?।])\1+/g, '$1').replace(/\.{3,}/g, '…').replace(/-{2,}/g, '–').replace(/([,;:])\1+/g, '$1');
    if (!W) { return s.replace(/[ \t]{2,}/g, ' ').trim(); }
    s = devToAscii(s);
    // dates dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy
    s = s.replace(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g, function (m, d, mo, y) {
      d = Number(d); mo = Number(mo);
      if (d < 1 || d > 31 || mo < 1 || mo > 12) { return m; }
      return numberWords(d, l) + ' ' + MONTHS[l][mo - 1] + ' ' + numberWords(Number(y), l);
    });
    // times 12:30 (not inside a bigger number), optional am/pm
    s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!:)(\s*(?:वाजता|वाजले|वाजून|बजे|बजकर))?/g, function (m, h, mi, after) {
      h = Number(h); mi = Number(mi);
      // "10:00 बजे" → "दस बजे" (the text already says o'clock)
      if (!mi) { return numberWords(h, l) + (after || ' ' + W.oclock); }
      return numberWords(h, l) + ' ' + W.past + ' ' + numberWords(mi, l) + ' ' + W.minutes + (after || '');
    });
    // currency: ₹1,250.50 / Rs. 500 / रु. 20 / 500 रुपये
    s = s.replace(/(?:₹|\bRs\.?|\bINR|रु\.?)\s?(\d[\d,]*)(?:\.(\d{1,2}))?/gi, function (m, a, p) {
      var r = numberWords(Number(a.replace(/,/g, '')), l) + ' ' + W.rupees;
      if (p && Number(p)) { r += ' ' + numberWords(Number(p.length === 1 ? p + '0' : p), l) + ' ' + W.paise; }
      return r;
    });
    // percentages
    s = s.replace(/(\d[\d,]*(?:\.\d+)?)\s?%/g, function (m, n) { return n + ' ' + W.percent; });
    // Marathi ordinals: 1ला 2री 3रे 4था 5वा 10वी 21वे
    if (l === 'mr') {
      s = s.replace(/\b(\d{1,3})\s?(ला|ली|ले|रा|री|रे|था|थी|थे|वा|वी|वे)(?![ऀ-ॿ])/g, function (m, n, suf) {
        n = Number(n);
        var g = /[ाा]$|ा$/.test(suf) ? 0 : /ी$/.test(suf) ? 1 : 2;
        if (MR_ORD[n]) { return MR_ORD[n][g]; }
        var w = numberWords(n, l);
        return w + (['वा', 'वी', 'वे'][g]);
      });
    }
    // numbers: 1,23,456.78 / -5 / 2024
    s = s.replace(/(^|[^\d.,])(-)?(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d+))?(?![\d])/g, function (m, pre, neg, a, frac) {
      var n = Number(a.replace(/,/g, ''));
      if (n >= 1e12) { return m; }
      var w = frac ? decimalWords(n, frac, l) : numberWords(n, l);
      return pre + (neg ? W.minus + ' ' : '') + w;
    });
    // acronyms (2–6 capitals, optional dots): AI → ए आय, U.S. → यू एस
    s = s.replace(/\b((?:[A-Z]\.){2,6}|[A-Z]{2,6})(?![a-z])/g, function (m) {
      var letters = m.replace(/\./g, '');
      return KEEP_ACRONYMS.test(letters) ? m : spellAcronym(letters, l);
    });
    return s.replace(/[ \t]{2,}/g, ' ').replace(/ +([,.?!।])/g, '$1').trim();
  }

  /** Pause after a chunk (provider / offline audio played chunk by chunk): longer after a sentence end. */
  function gapAfter(text) {
    var t = str(text).trim();
    if (/[।॥.?!…]["'”’)\]]*$/.test(t)) { return 280; }
    if (/[,;:–—]$/.test(t)) { return 120; }
    return 60;
  }

  // a full stop / ? / ! only ends a sentence before a space or the end (not in 3.5, 12.30, www.x.com); । ॥ always
  var BREAK_RE = /(?:[।॥]+|[.?!…]+(?=\s|$))["'”’)\]]*\s*|\n+/g;
  /** Cut one long piece at the last space / comma / danda-like pause before max; never inside a word. */
  function cutLong(text, offset, max, out) {
    var s = text, base = offset;
    while (s.length > max) {
      var win = s.slice(0, max + 1), cut = -1, comma = -1;
      var m, re = /[,;:–—]\s+|\s+/g;
      while ((m = re.exec(win))) {
        if (m.index > 0 && m.index + m[0].length <= max + 1) {
          cut = m.index + m[0].length;
          if (/^[,;:–—]/.test(m[0])) { comma = cut; }
        }
      }
      // a natural pause: prefer the last comma / semicolon when it is past a third of the piece
      if (comma > max / 3) { cut = comma; }
      if (cut <= 0) {                              // one word longer than max: keep it whole up to the next space
        var next = s.search(/\s/);
        cut = next > 0 ? next + 1 : s.length;
      }
      var piece = s.slice(0, cut);
      pushTrim(out, piece, base);
      base += cut; s = s.slice(cut);
    }
    if (s) { pushTrim(out, s, base); }
  }
  function pushTrim(out, piece, base) {
    var lead = piece.length - piece.replace(/^\s+/, '').length;
    var t = piece.trim();
    if (t) { out.push({ text: t, start: base + lead, end: base + lead + t.length }); }
  }
  /** text → sentence chunks [{text, start, end}] (offsets into text). */
  function split(text, lang, opts) {
    text = str(text);
    var max = Math.max(20, (opts && opts.max) || PROVIDER_MAX);
    var out = [], last = 0, m;
    BREAK_RE.lastIndex = 0;
    while ((m = BREAK_RE.exec(text))) {
      var end = m.index + m[0].length;
      cutLong(text.slice(last, end), last, max, out);
      last = end;
      if (m[0].length === 0) { BREAK_RE.lastIndex++; }
    }
    if (last < text.length) { cutLong(text.slice(last), last, max, out); }
    return out;
  }
  /**
   * segments [{text, start, end}] → flat chunks {text, say, segment, segmentEnd, charStart, charEnd, start, end}.
   * say = normalize(text, lang) (what the voice gets; offsets stay in the original text). opts.group (synthesized
   * audio): consecutive sentences are joined into one request — at most opts.sentences (3) and max chars — so the
   * intonation flows; a group never starts in the middle of a sentence.
   */
  function chunksFor(input, max, opts) {
    opts = opts || {};
    var segs = input.segments && input.segments.length ? input.segments : [{ text: str(input.text) }];
    var all = [];
    segs.forEach(function (seg, si) {
      split(seg.text, input.lang, { max: max }).forEach(function (c) {
        all.push({ text: c.text, charStart: c.start, charEnd: c.end, segment: si, segmentEnd: si, start: seg.start, end: seg.end });
      });
    });
    if (opts.group) {
      var limit = Math.max(1, opts.sentences || 3), out = [];
      all.forEach(function (c) {
        var last = out[out.length - 1];
        var ends = last && /[।॥.?!…]["'”’)\]]*$/.test(last.text);
        if (last && last.n < limit && last.text.length + 1 + c.text.length <= max && (!ends || last.n < limit)) {
          last.text += ' ' + c.text;
          last.segmentEnd = c.segment; last.end = c.end;
          if (c.segment === last.segment) { last.charEnd = c.charEnd; }
          if (/[।॥.?!…]["'”’)\]]*$/.test(c.text)) { last.n++; }
        } else {
          out.push(Object.assign({}, c, { n: /[।॥.?!…]["'”’)\]]*$/.test(c.text) ? 1 : 0 }));
        }
      });
      all = out.map(function (c) { var o = Object.assign({}, c); delete o.n; return o; });
    }
    all.forEach(function (c) { c.say = normalize(c.text, input.lang); });
    return all.filter(function (c) { return c.say; });
  }

  function voiceLangMatch(v, lang) { return baseLang(v.lang) === baseLang(lang); }
  var KNOWN_GENDER = { aarohi: 'female', manohar: 'male', swara: 'female', madhur: 'male', kalpana: 'female', hemant: 'male',
    kore: 'female', puck: 'male', charon: 'male', aoede: 'female', fenrir: 'male', leda: 'female', orus: 'male', zephyr: 'female',
    coral: 'female', alloy: 'neutral', ash: 'male', ballad: 'male', echo: 'male', fable: 'male', nova: 'female', onyx: 'male',
    sage: 'female', shimmer: 'female', verse: 'male', kristin: 'female', john: 'male', priyamvada: 'female', pratham: 'male' };
  /**
   * Pure: a friendlier label for a voice. "Microsoft Aarohi Online (Natural) - Marathi (India)" →
   * {short: 'Aarohi', vendor: 'Edge', natural: true, gender: 'female', label: 'Aarohi — Edge natural voice (female)'}.
   */
  function describeVoice(v) {
    v = v || {};
    var name = str(v.name), m = /^Microsoft\s+(\S+)\s+Online\s*\(Natural\)/i.exec(name);
    var short = m ? m[1] : (/^Google\s/i.test(name) ? name : name.replace(/^Microsoft\s+/i, '').replace(/\s*-\s*.*$/, ''));
    var key = str(short).split(/\s|\(/)[0].toLowerCase();
    var gender = v.gender || KNOWN_GENDER[key] || '';
    var vendor = m || /^Microsoft/i.test(name) ? 'Edge' : /^Google/i.test(name) ? 'Google' : '';
    var natural = !!m || /natural/i.test(name);
    var label = short + (vendor ? ' — ' + vendor + (natural ? ' natural voice' : ' voice') : '') + (gender ? ' (' + gender + ')' : '');
    return { short: short, vendor: vendor, natural: natural, gender: gender, label: label };
  }
  /**
   * Pure engine choice. engines = SNETTS.engines() output. → {engine, voice, lang, needsConsent, consentKey,
   * hindiFallback, reason, alternatives:[same shape]} or null when nothing can speak the language.
   */
  function pick(lang, prefs, engines) {
    prefs = normalizePrefs(prefs);
    lang = baseLang(lang) || 'en';
    var byId = {};
    (engines || []).forEach(function (e) { if (e && e.id) { byId[e.id] = e; } });
    var want = prefs.voices[lang];
    function voiceFrom(e, l) {
      var vs = (e.voices || []).filter(function (v) { return voiceLangMatch(v, l); });
      if (!vs.length) { return null; }
      var chosen = want && vs.filter(function (v) { return v.id === want; })[0];
      return chosen || vs[0];
    }
    function candNatural(id, l) {
      var e = byId[id];
      if (!e || !e.available) { return null; }
      var vs = (e.voices || []).filter(function (v) { return voiceLangMatch(v, l) && describeVoice(v).natural; });
      if (!vs.length) { return null; }
      var chosen = (want && vs.filter(function (v) { return v.id === want; })[0]) || vs[0];
      var key = CONSENT[id] || '';
      return { engine: id, voice: chosen, lang: l, needsConsent: !!key && !prefs[key], consentKey: key, hindiFallback: false,
        reason: describeVoice(chosen).label + ' (online)' };
    }
    function cand(id, l, why, hindi) {
      var e = byId[id];
      if (!e || !e.available) { return null; }
      var voice = null;
      if (id === 'local' || id === 'browser-online' || id === 'offline-model') {
        voice = voiceFrom(e, l);
        if (!voice) { return null; }
      } else if (id === 'provider') {
        voice = (want && (e.voices || []).filter(function (v) { return v.id === want; })[0]) || (e.voices || [])[0] || null;
      }
      var key = CONSENT[id] || '';
      return { engine: id, voice: voice, lang: l, needsConsent: !!key && !prefs[key], consentKey: key, hindiFallback: !!hindi, reason: why };
    }
    var list;
    if (lang === 'mr') {
      // Marathi: desktop browsers have no local Marathi voice (Chrome has none at all; a voice of another language
      // speaks Devanagari as silence). Engines that really speak Marathi first: Gemini / Vertex AI speech (native
      // Marathi), Edge's online "(Natural)" Marathi voices, OpenAI speech (Marathi instructions); then, with
      // allowHindiFallback (default on), a Hindi voice reading the Devanagari text; else null (the "no voice" message).
      var prov = byId.provider || {};
      var gem = prov.provider === 'gemini' || prov.provider === 'vertex';
      var gemWhy = prov.provider === 'vertex' ? 'Vertex AI Gemini speech (native Marathi)' : 'Gemini speech (native Marathi)';
      list = [
        gem ? cand('provider', lang, gemWhy) : null,
        candNatural('browser-online', lang),
        !gem ? cand('provider', lang, 'your AI provider (Marathi instructions)') : null,
        cand('offline-model', lang, 'model on this device'),
        cand('local', lang, 'browser voice on this device'),
        cand('browser-online', lang, 'browser online voice')
      ];
      if (prefs.allowHindiFallback) {
        list.push(cand('offline-model', 'hi', HINDI_WHY + ' — offline voice', true));
        list.push(cand('local', 'hi', HINDI_WHY + ' — browser voice on this device', true));
        list.push(cand('browser-online', 'hi', HINDI_WHY + ' — online voice', true));
      }
    } else {
      list = [
        cand('offline-model', lang, 'offline voice installed with the extension'),
        cand('local', lang, 'browser voice on this device'),
        cand('provider', lang, 'your AI provider'),
        cand('browser-online', lang, 'browser online voice')
      ];
    }
    // the same engine + voice only once (the natural-voice pass and the plain pass can find the same voice)
    var seen = {};
    list = list.filter(function (c) { if (!c) { return false; } var k = c.engine + '|' + (c.voice && c.voice.id) + '|' + c.lang; if (seen[k]) { return false; } seen[k] = true; return true; });
    list = list.filter(Boolean);
    if (prefs.engine !== 'auto') {
      list.sort(function (a, b) { return (b.engine === prefs.engine) - (a.engine === prefs.engine); });
    }
    if (!list.length) { return null; }
    var first = list[0];
    return Object.assign({}, first, { alternatives: list.slice(1) });
  }
  var HINDI_WHY = 'Hindi voice (no Marathi voice here)';

  /**
   * Pure: can this engine speak lang? speechSynthesis / offline engines only with a voice of that language (a voice of
   * another language reads Devanagari as silence); the provider speaks every language it is asked to.
   */
  function canSpeak(engine, lang) {
    if (!engine || !engine.available) { return false; }
    if (engine.id === 'provider') { return true; }
    return (engine.voices || []).some(function (v) { return voiceLangMatch(v, lang); });
  }
  /** Pure: what to do when pick() found nothing (shown instead of silence). */
  function noVoiceMessage(lang, prefs) {
    var name = langName(lang) || 'this language', l = baseLang(lang);
    var out = 'No voice can read ' + name + ' here. To hear it: set Gemini, ☁ Vertex AI or OpenAI as the AI provider (Settings), ' +
      'or add an OpenAI speech key in Options → 🎙 Dictate';
    if (l === 'mr') {
      out += ', or open the page in Microsoft Edge (online Marathi voices)';
      if (prefs && normalizePrefs(prefs).allowHindiFallback === false) { out += ', or turn on "use a Hindi voice for Marathi" in Options → 🔊 Read aloud'; }
      else { out += ', or install a Hindi voice in Windows (Settings → Time & language → Speech)'; }
    } else {
      out += ', or install a ' + name + ' voice in Windows (Settings → Time & language → Speech)';
    }
    return out + '.';
  }
  var ENGINE_SHORT = { 'offline-model': 'offline voice in the extension', local: 'browser voice on this device', provider: 'your AI provider',
    'browser-online': 'online browser voice' };
  /** Pure: one line for the bar / Options: which voice speaks. choice = pick() output (or {engine, voice, lang, hindiFallback, reason}). */
  function choiceLabel(choice, providerLabel) {
    if (!choice || !choice.engine) { return ''; }
    var v = choice.voice, browser = choice.engine === 'local' || choice.engine === 'browser-online';
    var vn = v && typeof v === 'object' ? (browser ? describeVoice(v).short : '') || v.name || v.id : (v || '');
    var where = choice.engine === 'provider' && providerLabel ? providerLabel : ENGINE_SHORT[choice.engine] || choice.engine;
    if (choice.hindiFallback) { return '🔊 ' + HINDI_WHY + (vn ? ' — ' + vn : '') + ' · ' + where; }
    return '🔊 ' + (vn ? vn + ' · ' : '') + where + (choice.lang ? ' (' + langName(choice.lang) + ')' : '');
  }

  // ── cache (the service worker keeps the audio; these helpers are pure) ──
  /** Cache key text: engine | voice | lang | text (the SW hashes it with SHA-256). */
  function cacheKeyText(engine, voice, lang, text, extra) {
    return [str(engine), str(voice), baseLang(lang), str(extra), str(text)].join('\u0001');
  }
  /**
   * LRU eviction plan. entries [{key, size, at}], max bytes, incoming size → keys to delete (oldest first) so the
   * total plus incoming fits. An incoming item bigger than max evicts nothing and is not stored (returns null).
   */
  function evictPlan(entries, max, incoming) {
    incoming = Number(incoming) || 0;
    if (incoming > max) { return null; }
    var total = 0;
    (entries || []).forEach(function (e) { total += Number(e.size) || 0; });
    var sorted = (entries || []).slice().sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
    var drop = [];
    for (var i = 0; i < sorted.length && total + incoming > max; i++) { drop.push(sorted[i].key); total -= Number(sorted[i].size) || 0; }
    return drop;
  }

  // ── provider request bodies (pure; used by background/tts-bg.js through SNEVideoAiBg.tts) ──
  /** → {voice, instructions} for the configured provider and language (Marathi: natural Marathi pronunciation). */
  function providerOptions(provider, lang, voice) {
    var name = langName(lang);
    var l = baseLang(lang);
    if (provider === 'gemini' || provider === 'vertex') {
      // video-ai-bg.js sends "<instructions>: <text>"; Vertex AI also takes the language (BCP-47, e.g. mr-IN)
      var gi = l === 'mr' ? 'Read the following Marathi text naturally, at a calm narration pace, with correct Marathi pronunciation'
        : l && l !== 'en' ? 'Read the following ' + name + ' text naturally, at a calm narration pace' : '';
      var go = { voice: /^[A-Z][a-z]+$/.test(str(voice)) ? voice : 'Kore', instructions: gi };
      if (provider === 'vertex' && BCP47[l]) { go.languageCode = BCP47[l]; }
      return go;
    }
    if (provider === 'openai') {
      var instr = l && l !== 'en'
        ? 'Speak in natural ' + name + (l === 'mr' ? ' (मराठी) with correct Marathi pronunciation, not Hindi' : '') + '. Read the text exactly as written, at a calm, clear pace.'
        : 'Read the text exactly as written, at a calm, clear pace.';
      return { voice: /^(alloy|ash|ballad|coral|echo|fable|nova|onyx|sage|shimmer|verse)$/.test(str(voice)) ? voice : 'coral', instructions: instr };
    }
    return null;
  }
  var PROVIDER_VOICES = {
    openai: ['coral', 'nova', 'shimmer', 'sage', 'alloy', 'ash', 'ballad', 'echo', 'fable', 'onyx', 'verse'],
    gemini: ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus'],
    vertex: ['Kore', 'Aoede', 'Leda', 'Zephyr', 'Puck', 'Charon', 'Fenrir', 'Orus']
  };
  var BCP47 = { mr: 'mr-IN', hi: 'hi-IN', en: 'en-US', de: 'de-DE', gu: 'gu-IN', ta: 'ta-IN', te: 'te-IN', kn: 'kn-IN', bn: 'bn-IN',
    fr: 'fr-FR', es: 'es-ES', it: 'it-IT', pt: 'pt-BR', nl: 'nl-NL', ja: 'ja-JP', zh: 'cmn-CN' };

  // ── WAV helpers (pure) ──
  function wavInfo(bytes) {
    if (!bytes || bytes.length < 44 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'RIFF') { return null; }
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), p = 12, fmt = null;
    while (p + 8 <= bytes.length) {
      var id = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]), size = v.getUint32(p + 4, true);
      if (id === 'fmt ') { fmt = { channels: v.getUint16(p + 10, true), rate: v.getUint32(p + 12, true), bits: v.getUint16(p + 22, true) }; }
      if (id === 'data') { return fmt ? { fmt: fmt, data: bytes.subarray(p + 8, Math.min(bytes.length, p + 8 + size)) } : null; }
      p += 8 + size + (size % 2);
    }
    return null;
  }
  function wavHeader(dataLen, fmt) {
    var b = new Uint8Array(44), v = new DataView(b.buffer);
    function s(o, t) { for (var i = 0; i < t.length; i++) { b[o + i] = t.charCodeAt(i); } }
    var block = fmt.channels * fmt.bits / 8;
    s(0, 'RIFF'); v.setUint32(4, 36 + dataLen, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, fmt.channels, true); v.setUint32(24, fmt.rate, true); v.setUint32(28, fmt.rate * block, true); v.setUint16(32, block, true);
    v.setUint16(34, fmt.bits, true); s(36, 'data'); v.setUint32(40, dataLen, true);
    return b;
  }
  /** Joins WAV files with the same format into one (MP3 parts are joined by plain concatenation). */
  function joinAudio(parts, mime) {
    parts = (parts || []).filter(function (p) { return p && p.length; });
    if (!/wav/.test(str(mime))) {
      var n = 0; parts.forEach(function (p) { n += p.length; });
      var out = new Uint8Array(n), o = 0; parts.forEach(function (p) { out.set(p, o); o += p.length; });
      return out;
    }
    var infos = parts.map(wavInfo).filter(Boolean);
    if (!infos.length) { return new Uint8Array(0); }
    var fmt = infos[0].fmt;
    if (fmt.bits !== 16) {
      var len = 0; infos.forEach(function (i) { len += i.data.length; });
      var res = new Uint8Array(44 + len); res.set(wavHeader(len, fmt), 0);
      var off = 44; infos.forEach(function (i) { res.set(i.data, off); off += i.data.length; });
      return res;
    }
    var pcm = infos.map(function (i) { return trimSilence(toInt16(i.data), fmt.channels); });
    var joined = crossfadeJoin(pcm, Math.round(fmt.rate * 0.008) * fmt.channels, Math.round(fmt.rate * 0.06) * fmt.channels);
    var bytes = new Uint8Array(joined.buffer, joined.byteOffset, joined.byteLength);
    var out2 = new Uint8Array(44 + bytes.length); out2.set(wavHeader(bytes.length, fmt), 0); out2.set(bytes, 44);
    return out2;
  }
  function toInt16(bytes) { var a = new Int16Array(Math.floor(bytes.length / 2)); var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); for (var i = 0; i < a.length; i++) { a[i] = v.getInt16(i * 2, true); } return a; }
  /** Drops near-silence (|x| < 1 %) at both ends, keeping 20 ms. */
  function trimSilence(a, channels) {
    var th = 328, keep = 441 * (channels || 1), s = 0, e = a.length - 1;
    while (s < a.length && Math.abs(a[s]) < th) { s++; }
    while (e > s && Math.abs(a[e]) < th) { e--; }
    if (s >= a.length) { return new Int16Array(0); }
    return a.subarray(Math.max(0, s - keep), Math.min(a.length, e + 1 + keep));
  }
  /** Joins PCM parts with a short gap of silence and a linear cross-fade at each edge (no clicks). */
  function crossfadeJoin(parts, fade, gap) {
    var total = 0; parts.forEach(function (p, i) { total += p.length + (i ? gap : 0); });
    var out = new Int16Array(total), o = 0;
    parts.forEach(function (p, i) {
      if (i) { o += gap; }
      for (var k = 0; k < p.length; k++) {
        var g = 1;
        if (fade > 0 && k < fade) { g = k / fade; }
        if (fade > 0 && p.length - 1 - k < fade) { g = Math.min(g, (p.length - 1 - k) / fade); }
        out[o + k] = Math.round(p[k] * g);
      }
      o += p.length;
    });
    return out;
  }
  /** Float32 PCM → 16-bit mono WAV bytes (offline model output). */
  function floatToWav(samples, rate) {
    var n = samples.length, b = new Uint8Array(44 + n * 2), v = new DataView(b.buffer);
    b.set(wavHeader(n * 2, { channels: 1, rate: rate, bits: 16 }), 0);
    for (var i = 0; i < n; i++) { var x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    return b;
  }
  function b64ToBytes(b64) {
    var bin = atob(str(b64).replace(/^data:[^,]*,/, '')), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { out[i] = bin.charCodeAt(i); }
    return out;
  }

  /** Pure: the next indexes to prefetch from index i (PREFETCH ahead), not yet requested. */
  function prefetchPlan(i, total, requested) {
    var out = [];
    for (var k = i; k < Math.min(total, i + 1 + PREFETCH); k++) { if (!requested[k]) { out.push(k); } }
    return out;
  }

  var pure = {
    PREFS_KEY: PREFS_KEY, ENGINE_IDS: ENGINE_IDS, LABELS: LABELS, CONSENT: CONSENT, PROVIDER_VOICES: PROVIDER_VOICES,
    LOCAL_MAX: LOCAL_MAX, PROVIDER_MAX: PROVIDER_MAX, PREFETCH: PREFETCH, RATE_MIN: RATE_MIN, RATE_MAX: RATE_MAX, RATE_STEP: RATE_STEP,
    NORM_V: NORM_V, normalize: normalize, numberWords: numberWords, gapAfter: gapAfter, describeVoice: describeVoice,
    baseLang: baseLang, langName: langName, normalizePrefs: normalizePrefs, clampRate: clampRate, rateFor: rateFor, split: split, chunksFor: chunksFor, pick: pick,
    canSpeak: canSpeak, noVoiceMessage: noVoiceMessage, choiceLabel: choiceLabel, HINDI_WHY: HINDI_WHY, BCP47: BCP47,
    cacheKeyText: cacheKeyText, evictPlan: evictPlan, providerOptions: providerOptions,
    wavInfo: wavInfo, joinAudio: joinAudio, floatToWav: floatToWav, b64ToBytes: b64ToBytes, prefetchPlan: prefetchPlan
  };

  // ═════════════ browser side ═════════════
  var hasChrome = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage;
  var synth = root && root.speechSynthesis;

  function send(msg) {
    return new Promise(function (resolve, reject) {
      if (!hasChrome) { reject(new Error('Not running in the extension.')); return; }
      try {
        chrome.runtime.sendMessage(msg, function (r) {
          var e = chrome.runtime.lastError;
          if (e) { reject(new Error(e.message)); return; }
          if (!r) { reject(new Error('No answer from the extension (reload the page).')); return; }
          if (r.error) { reject(new Error(r.error)); return; }
          resolve(r);
        });
      } catch (e) { reject(e); }
    });
  }

  var prefs = {
    get: function () {
      return new Promise(function (resolve) {
        if (!hasChrome || !chrome.storage) { resolve(normalizePrefs(null)); return; }
        chrome.storage.local.get(PREFS_KEY, function (d) { resolve(normalizePrefs(d && d[PREFS_KEY])); });
      });
    },
    set: function (patch) {
      return prefs.get().then(function (cur) {
        var next = Object.assign({}, cur, patch || {});
        if (patch && patch.voices) { next.voices = Object.assign({}, cur.voices, patch.voices); }
        if (patch && patch.rates) { next.rates = Object.assign({}, cur.rates, patch.rates); }
        next = normalizePrefs(next);
        return new Promise(function (resolve) {
          var o = {}; o[PREFS_KEY] = next;
          chrome.storage.local.set(o, function () { resolve(next); });
        });
      });
    }
  };
  function consent(key) {
    if (key !== 'consentOnline' && key !== 'consentProvider') { return prefs.get(); }
    var p = {}; p[key] = true;
    return prefs.set(p);
  }

  function browserVoices() {
    if (!synth) { return Promise.resolve([]); }
    var now = synth.getVoices() || [];
    if (now.length) { return Promise.resolve(now); }
    return new Promise(function (resolve) {
      var done = false;
      var finish = function () { if (done) { return; } done = true; resolve(synth.getVoices() || []); };
      try { synth.addEventListener('voiceschanged', finish, { once: true }); } catch (e) { synth.onvoiceschanged = finish; }
      setTimeout(finish, 1500);
    });
  }
  function voiceOf(v) {
    var d = describeVoice({ name: v.name });
    return { id: v.voiceURI || v.name, name: v.name, label: d.label, gender: d.gender, natural: d.natural, lang: v.lang, local: !!v.localService };
  }

  /** → the engine list (see CONTRACT). */
  function engines() {
    var info = send({ type: 'SNE_TTS_INFO' }).catch(function (e) { return { error: e.message }; });
    return Promise.all([browserVoices(), info]).then(function (r) {
      var vs = r[0], inf = r[1] || {};
      var local = vs.filter(function (v) { return v.localService; }).map(voiceOf);
      var online = vs.filter(function (v) { return !v.localService; }).map(voiceOf);
      var prov = inf.provider || {}, off = inf.offline || {};
      return [
        { id: 'offline-model', label: LABELS['offline-model'], available: !!off.available, needsConsent: false,
          voices: (off.models || []).map(function (m) { return { id: m.id, name: m.name || m.id, lang: m.lang, local: true, gender: m.gender || '' }; }),
          note: off.available ? 'Runs on this device; the text never leaves it.' : (off.note || 'No on-device voice model is installed (see libs/tts/README.md).') },
        { id: 'local', label: LABELS.local, available: !!synth && local.length > 0, needsConsent: false, voices: local,
          note: local.length ? 'Voices installed in the browser / operating system; the text stays on this device.' : 'No local browser voices.' },
        { id: 'provider', provider: prov.provider, label: prov.label ? 'Your AI provider (' + prov.label + ')' : LABELS.provider, available: !!prov.available, needsConsent: true,
          voices: (PROVIDER_VOICES[prov.provider] || []).map(function (v) { return { id: v, name: v, lang: '*', local: false, gender: KNOWN_GENDER[v.toLowerCase()] || '' }; }),
          note: prov.available ? 'The text is sent to ' + prov.label + ' (your own access); audio is cached on this device.' : (prov.note || 'Needs OpenAI, Gemini or Vertex AI as the AI provider.') },
        { id: 'browser-online', label: LABELS['browser-online'], available: !!synth && online.length > 0, needsConsent: true, voices: online,
          note: 'Online voices of the browser (e.g. Edge "Online (Natural)", Google voices): the text is sent to the browser vendor\'s speech service.' }
      ];
    });
  }

  /** The speechSynthesis voice: by id, else the first of the language, else null (never a voice of another language). */
  function findVoice(id, lang) {
    var vs = (synth && synth.getVoices()) || [];
    return (id && vs.filter(function (v) { return (v.voiceURI || v.name) === id; })[0]) ||
      vs.filter(function (v) { return baseLang(v.lang) === baseLang(lang); })[0] || null;
  }
  function noVoiceError(lang, prefsNow) {
    var e = new Error(noVoiceMessage(lang, prefsNow));
    e.noVoice = true;
    return e;
  }

  // ── playback of synthesized audio: <audio> (keeps pitch at other rates), WebAudio when the page blocks blob media ──
  function playBytes(bytes, mime, opts) {
    var stopped = false, el = null, src = null, ctx = null, url = null;
    var p = new Promise(function (resolve, reject) {
      var useWebAudio = function () {
        try {
          var AC = root.AudioContext || root.webkitAudioContext;
          ctx = new AC();
          ctx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).then(function (buf) {
            if (stopped) { resolve(); return; }
            src = ctx.createBufferSource(); src.buffer = buf; src.playbackRate.value = opts.rate || 1;
            var g = ctx.createGain(); g.gain.value = opts.volume == null ? 1 : opts.volume;
            src.connect(g); g.connect(ctx.destination);
            src.onended = function () { try { ctx.close(); } catch (e) { /* closed */ } resolve(); };
            src.start();
          }, reject);
        } catch (e) { reject(e); }
      };
      try {
        url = URL.createObjectURL(new Blob([bytes], { type: mime }));
        el = new Audio();
        el.preservesPitch = true;
        el.playbackRate = opts.rate || 1;
        el.volume = opts.volume == null ? 1 : opts.volume;
        el.onended = function () { cleanup(); resolve(); };
        el.onerror = function () { cleanup(); el = null; useWebAudio(); };
        el.src = url;
        var pr = el.play();
        if (pr && pr.catch) { pr.catch(function (e) { if (stopped) { resolve(); return; } cleanup(); el = null; if (e && e.name === 'NotAllowedError') { reject(e); } else { useWebAudio(); } }); }
      } catch (e) { useWebAudio(); }
    });
    function cleanup() { if (url) { try { URL.revokeObjectURL(url); } catch (e) { /* revoked */ } url = null; } }
    return {
      done: p,
      pause: function () { if (el) { el.pause(); } else if (ctx) { ctx.suspend(); } },
      resume: function () { if (el) { el.play(); } else if (ctx) { ctx.resume(); } },
      stop: function () { stopped = true; try { if (el) { el.pause(); el.src = ''; } if (src) { src.stop(); } if (ctx) { ctx.close(); } } catch (e) { /* done */ } cleanup(); },
      setRate: function (r) { if (el) { el.playbackRate = r; } else if (src) { src.playbackRate.value = r; } }
    };
  }

  /**
   * The request was dropped on the way ("The message port closed before a response was received" — seen in Edge for
   * the first request while the shared offscreen document is being created, or a restarting service worker). The
   * same request is safe to send again: up to 2 more tries, 600 ms apart.
   */
  function isDropped(e) { return /message port closed|Receiving end does not exist|No answer from the extension/i.test(String(e && e.message || e)); }
  function sendRetry(msg, left, wait) {
    return send(msg).catch(function (e) {
      if (!isDropped(e) || left <= 0) { throw e; }
      return new Promise(function (r) { setTimeout(r, wait); }).then(function () { return sendRetry(msg, left - 1, wait); });
    });
  }
  function synthChunk(engine, voice, lang, text) {
    var msg = { type: 'SNE_TTS_SYNTH', payload: { engine: engine, voice: voice && voice.id || voice || '', lang: baseLang(lang), text: text } };
    return sendRetry(msg, 2, 600)
      .then(function (r) {
        var bytes = b64ToBytes(r.audio);
        if (!bytes.length) { throw new Error('The voice returned no audio.'); }
        return { bytes: bytes, mime: r.mime || 'audio/mpeg', cached: !!r.cached };
      });
  }

  /**
   * speak(opts) → controller. See CONTRACT. Chunks: speechSynthesis ≤ LOCAL_MAX chars, synthesized ≤ PROVIDER_MAX.
   * opts.synth (tests) replaces the service-worker call: (engine, voice, lang, text) → Promise<{bytes, mime}>;
   * opts.player (tests) replaces playback: (bytes, mime, opts) → {done, pause, resume, stop, setRate}.
   */
  function speak(opts) {
    opts = opts || {};
    var lang = baseLang(opts.lang) || 'en';
    var state = 'starting', index = 0, chunks = [], token = 0, current = null, keepAlive = null;
    var rate = clampRate(opts.rate, 1), pitch = clamp(opts.pitch, 0.5, 2, 1), volume = clamp(opts.volume, 0, 1, 1);
    var cache = {};            // index → Promise<{bytes, mime}>
    var engine = opts.engine, voice = opts.voice, utterances = [];
    var voiceLang = baseLang(opts.voiceLang) || lang;   // the voice's language (Hindi fallback: 'hi' reading Marathi text)
    var ctl = {
      get state() { return state; },
      get index() { return index; },
      get chunks() { return chunks; },
      pause: function () {
        if (state !== 'playing') { return; }
        setState('paused');
        if (isSpeech()) { try { synth.pause(); } catch (e) { /* paused */ } }
        else if (current) { current.pause(); }
      },
      resume: function () {
        if (state !== 'paused') { return; }
        setState('playing');
        if (isSpeech()) { try { synth.resume(); } catch (e) { /* resumed */ } if (synth && !synth.speaking) { playFrom(index); } }
        else if (current) { current.resume(); }
      },
      stop: function () { token++; halt(); setState('stopped'); },
      seekChunk: function (i) {
        i = Math.max(0, Math.min(chunks.length - 1, Number(i) || 0));
        token++; halt(); playFrom(i);
      },
      setRate: function (r) {
        rate = clampRate(r, rate);
        if (isSpeech()) { if (state === 'playing') { token++; halt(); playFrom(index); } }
        else if (current) { current.setRate(rate); }
      }
    };
    function isSpeech() { return engine === 'local' || engine === 'browser-online'; }
    function setState(s) { state = s; if (opts.onState) { try { opts.onState(s); } catch (e) { /* host */ } } }
    function fail(e) { halt(); setState('error'); if (opts.onError) { opts.onError(e instanceof Error ? e : new Error(String(e))); } }
    function halt() {
      if (keepAlive) { clearInterval(keepAlive); keepAlive = null; }
      if (isSpeech() && synth) { try { synth.cancel(); } catch (e) { /* idle */ } }
      if (current) { try { current.stop(); } catch (e) { /* done */ } current = null; }
    }
    function info(i) {
      var c = chunks[i];
      return { index: i, total: chunks.length, text: c.text, say: c.say, charStart: c.charStart, charEnd: c.charEnd, segment: c.segment,
        segmentEnd: c.segmentEnd, start: c.start, end: c.end };
    }
    function finish() { halt(); setState('ended'); if (opts.onEnd) { try { opts.onEnd(); } catch (e) { /* host */ } } }

    function speakChunk(i, my) {
      if (my !== token) { return; }
      if (i >= chunks.length) { finish(); return; }
      index = i;
      if (opts.onChunk) { try { opts.onChunk(i, info(i)); } catch (e) { /* host */ } }
      var u = new root.SpeechSynthesisUtterance(chunks[i].say || chunks[i].text);
      var v = findVoice(voice && voice.id || voice, voiceLang);
      if (!v) { fail(noVoiceError(lang)); return; }
      u.voice = v; u.lang = v.lang;
      utterances.push(u); if (utterances.length > 4) { utterances.shift(); }   // keep a reference: Chrome drops onend of collected utterances
      u.rate = rate; u.pitch = pitch; u.volume = volume;     // speechSynthesis takes 0.1–10; 0.5–3 is what voices handle well
      u.onend = function () { if (my === token && state !== 'stopped') { speakChunk(i + 1, my); } };
      u.onerror = function (ev) {
        if (my !== token) { return; }
        var err = ev && ev.error;
        if (err === 'interrupted' || err === 'canceled') { return; }
        fail(new Error('The voice stopped: ' + (err || 'unknown error')));
      };
      synth.speak(u);
    }
    function fetchChunk(k) {
      if (!cache[k]) {
        var fn = opts.synth || synthChunk;
        cache[k] = Promise.resolve().then(function () { return fn(engine, voice, lang, chunks[k].say || chunks[k].text); });
        cache[k].catch(function () { /* surfaced when played */ });
      }
      return cache[k];
    }
    function playAudio(i, my) {
      if (my !== token) { return; }
      if (i >= chunks.length) { finish(); return; }
      index = i;
      var requested = {}; Object.keys(cache).forEach(function (k) { requested[k] = true; });
      prefetchPlan(i, chunks.length, requested).forEach(fetchChunk);
      fetchChunk(i).then(function (a) {
        if (my !== token) { return; }
        if (opts.onChunk) { try { opts.onChunk(i, info(i)); } catch (e) { /* host */ } }
        var play = opts.player || playBytes;
        current = play(a.bytes, a.mime, { rate: rate, volume: volume });
        if (state === 'paused') { current.pause(); }
        current.done.then(function () {
          delete cache[i - 2];    // keep memory small; the SW cache keeps the audio
          if (my !== token || state === 'stopped') { return; }
          // a natural pause: longer after a sentence end, shorter after a comma (scaled with the speed)
          var gap = opts.gap === false ? 0 : Math.round(gapAfter(chunks[i].text) / Math.max(0.5, rate));
          setTimeout(function () { if (my === token && state !== 'stopped') { playAudio(i + 1, my); } }, gap);
        }, function (e) { if (my === token) { fail(e); } });
      }, function (e) { if (my === token) { fail(e); } });
    }
    function playFrom(i) {
      var my = ++token;
      setState('playing');
      if (isSpeech()) {
        if (!synth) { fail(new Error('This browser has no speech voices.')); return; }
        try { synth.cancel(); } catch (e) { /* idle */ }
        // Chrome stops long speech after ~15 s unless it is nudged; pause / resume keeps it going
        keepAlive = setInterval(function () {
          if (state === 'playing' && synth.speaking && !synth.paused) { try { synth.pause(); synth.resume(); } catch (e) { /* ignore */ } }
        }, 10000);
        speakChunk(i, my);
      } else {
        playAudio(i, my);
      }
    }

    function begin(choice, prefsNow) {
      if (!engine) {
        if (!choice) { fail(noVoiceError(lang, prefsNow)); return; }
        if (choice.needsConsent) {
          var e = new Error('Reading aloud with ' + (LABELS[choice.engine] || choice.engine) + ' sends the text out of this device. Allow it first.');
          e.needsConsent = choice.consentKey; e.choice = choice;
          fail(e); return;
        }
        // the text keeps its own language (normalisation); the voice may be a Hindi fallback (choice.lang 'hi')
        engine = choice.engine; voice = choice.voice; voiceLang = choice.lang || lang;
      }
      // a speechSynthesis engine without a voice of this language speaks nothing at all: say so instead
      if (isSpeech()) {
        if (!synth) { fail(new Error('This browser has no speech voices.')); return; }
        var fv = findVoice(voice && voice.id || voice, voiceLang);
        if (!fv) { fail(noVoiceError(lang, prefsNow)); return; }
        if (!choice) { voiceLang = baseLang(fv.lang) || voiceLang; }
      }
      if (opts.onVoice) {
        try { opts.onVoice({ engine: engine, voice: voice, lang: voiceLang, textLang: lang, hindiFallback: voiceLang === 'hi' && lang === 'mr',
          reason: choice && choice.reason || '' }); } catch (e2) { /* host */ }
      }
      chunks = chunksFor({ text: opts.text, segments: opts.segments, lang: lang }, isSpeech() ? LOCAL_MAX : PROVIDER_MAX,
        { group: !isSpeech() && opts.group !== false, sentences: opts.sentences || 3 });
      if (!chunks.length) { finish(); return; }
      playFrom(Math.max(0, Math.min(chunks.length - 1, Number(opts.startChunk) || 0)));
    }
    if (engine) { begin(null); }
    else {
      Promise.all([prefs.get(), engines()]).then(function (r) {
        var p = r[0];
        var ch = pick(lang, p, r[1]);
        if (opts.rate == null) { rate = rateFor(p, ch ? ch.lang : lang, ch && ch.voice && ch.voice.id); }
        if (opts.pitch == null) { pitch = p.pitch; }
        if (opts.volume == null) { volume = p.volume; }
        begin(ch, p);
      }, fail);
    }
    return ctl;
  }

  /** text → one audio file (provider / offline-model). */
  function synthesize(text, o) {
    o = o || {};
    var lang = baseLang(o.lang) || 'en';
    var go = function (engine, voice) {
      if (engine !== 'provider' && engine !== 'offline-model') { return Promise.reject(new Error('Saving audio needs the AI provider or an on-device model (browser voices can\'t be recorded).')); }
      var parts = chunksFor({ text: text, lang: lang }, PROVIDER_MAX, { group: true });
      var fn = o.synth || synthChunk, mime = '', out = [];
      return parts.reduce(function (pr, c) {
        return pr.then(function () { return fn(engine, voice, lang, c.say).then(function (a) { mime = mime || a.mime; out.push(a.bytes); }); });
      }, Promise.resolve()).then(function () {
        var bytes = joinAudio(out, mime);
        return { blob: new Blob([bytes], { type: mime || 'audio/mpeg' }), mime: mime || 'audio/mpeg' };
      });
    };
    if (o.engine) { return go(o.engine, o.voice); }
    return Promise.all([prefs.get(), engines()]).then(function (r) {
      var list = [pick(lang, r[0], r[1])].concat((pick(lang, r[0], r[1]) || {}).alternatives || []).filter(Boolean)
        .filter(function (c) { return c.engine === 'provider' || c.engine === 'offline-model'; });
      if (!list.length) { throw new Error('Saving audio needs Gemini, Vertex AI or OpenAI speech (Settings, or the OpenAI key of Options → Dictate) or an on-device voice model.'); }
      if (list[0].needsConsent) { var e = new Error('Allow sending the text to your AI provider first.'); e.needsConsent = list[0].consentKey; throw e; }
      return go(list[0].engine, list[0].voice);
    });
  }

  /** Dub mode: lower the video's own volume while speaking (on) and restore it (off). */
  var ducked = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function mixDucking(videoEl, on, level) {
    if (!videoEl || !ducked) { return; }
    level = clamp(level, 0, 1, 0.2);
    if (on) {
      if (!ducked.has(videoEl)) { ducked.set(videoEl, videoEl.volume); }
      videoEl.volume = Math.min(ducked.get(videoEl), level);
    } else if (ducked.has(videoEl)) {
      videoEl.volume = ducked.get(videoEl);
      ducked.delete(videoEl);
    }
  }

  var api = Object.assign({ __v: 1 }, pure, {
    engines: engines, speak: speak, synthesize: synthesize, synthChunk: synthChunk, prefs: prefs, consent: consent, mixDucking: mixDucking,
    clearCache: function () { return send({ type: 'SNE_TTS_CACHE', op: 'clear' }); },
    cacheInfo: function () { return send({ type: 'SNE_TTS_CACHE', op: 'info' }); }
  });
  if (root) { root.SNETTS = api; }
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : null));
