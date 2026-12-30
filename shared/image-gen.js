/**
 * SNEImageGen — pure helpers for image generation in the chat (no DOM, no network).
 * Used by background/image-gen-bg.js (service worker), sidepanel/image-gen-ui.js and the tests.
 *
 *   SIZES, normalizeSize(size) → '1024x1024' | '1536x1024' | '1024x1536'
 *   clampCount(n) → 1..4
 *   pickBackend(settings, prefs, copilotMeta) → { kind: 'openai'|'gemini'|'copilot'|'svg', model, label }
 *   openaiBody(model, prompt, size, n) / parseOpenAI(json) → [dataUrl]
 *   geminiRequest(model, prompt, size, n) → { method: 'generateContent'|'predict', body }
 *   parseGemini(json) → [dataUrl]
 *   SVG_SYSTEM, svgUserPrompt(prompt, size, style), extractSvg(text), sanitizeSvg(svg) → safe SVG or ''
 *   svgDataUrl(svg)
 *   editPlan(backend, hasSvg) → 'edit'|'svg-edit'|'regenerate', dataUrlParts, editInstruction, combinedPrompt,
 *   openaiEditFields, geminiEditBody, SVG_EDIT_SYSTEM, svgEditUserPrompt   (Image Studio ✨ Generate "Enhance")
 * Everything goes to the user's own configured provider only; the SVG fallback asks the chat model.
 */
(function (root) {
  'use strict';

  var SIZES = ['1024x1024', '1536x1024', '1024x1536'];
  var ASPECT = { '1024x1024': '1:1', '1536x1024': '3:2', '1024x1536': '2:3' };
  var IMAGEN_ASPECT = { '1024x1024': '1:1', '1536x1024': '4:3', '1024x1536': '3:4' };
  var DALLE3_SIZE = { '1024x1024': '1024x1024', '1536x1024': '1792x1024', '1024x1536': '1024x1792' };
  var DEFAULTS = { openaiModel: 'gpt-image-1', geminiModel: 'gemini-2.5-flash-image', size: '1024x1024' };
  var STYLES = ['Photo', 'Illustration', 'Flat icon', 'Diagram', 'Watercolor', '3D render'];

  function normalizeSize(size) { return SIZES.indexOf(String(size)) >= 0 ? String(size) : DEFAULTS.size; }
  function clampCount(n) { n = parseInt(n, 10); return isFinite(n) ? Math.max(1, Math.min(4, n)) : 1; }
  function aspectOf(size) { return ASPECT[normalizeSize(size)]; }

  /** Copilot: a model whose metadata says it can generate images (images endpoint or image type). */
  function copilotImageModel(meta) {
    var ids = Object.keys(meta || {});
    for (var i = 0; i < ids.length; i++) {
      var m = meta[ids[i]] || {};
      var eps = Array.isArray(m.supported_endpoints) ? m.supported_endpoints : [];
      var ep = eps.some(function (e) { return /images\/generations/.test(String(e)); });
      if (ep || /^image/i.test(String(m.type || ''))) { return ids[i]; }
    }
    return '';
  }

  function pickBackend(settings, prefs, copilotMeta) {
    var s = settings || {}, p = prefs || {};
    var chatModel = s.model || 'the chat model';
    var svg = { kind: 'svg', model: chatModel, label: 'SVG drawn by ' + chatModel + (p.preferSvg ? '' : ' (your provider has no image API)') };
    if (p.preferSvg) { svg.label = 'SVG drawn by ' + chatModel; return svg; }
    if (s.provider === 'openai') {
      var om = p.openaiModel || DEFAULTS.openaiModel;
      return { kind: 'openai', model: om, label: 'OpenAI ' + om };
    }
    if (s.provider === 'gemini') {
      var gm = p.geminiModel || DEFAULTS.geminiModel;
      return { kind: 'gemini', model: gm, label: 'Gemini ' + gm };
    }
    if (s.provider === 'copilot') {
      var cm = copilotImageModel(copilotMeta);
      if (cm) { return { kind: 'copilot', model: cm, label: 'GitHub Copilot ' + cm }; }
    }
    return svg;
  }

  // ── OpenAI (and Copilot's OpenAI-style images endpoint) ──
  function openaiBody(model, prompt, size, n) {
    size = normalizeSize(size);
    if (/^dall-e-3$/i.test(model)) {
      return { model: model, prompt: prompt, size: DALLE3_SIZE[size], n: 1, response_format: 'b64_json' };
    }
    if (/^dall-e/i.test(model)) {
      return { model: model, prompt: prompt, size: '1024x1024', n: clampCount(n), response_format: 'b64_json' };
    }
    // gpt-image-* always returns base64 and rejects response_format
    return { model: model, prompt: prompt, size: size, n: clampCount(n) };
  }

  function asDataUrl(b64, mime) {
    var s = String(b64 || '').replace(/\s+/g, '');
    if (!s) { return ''; }
    if (/^data:image\//.test(s)) { return s; }
    return 'data:' + (mime || 'image/png') + ';base64,' + s;
  }

  function parseOpenAI(json) {
    var list = json && Array.isArray(json.data) ? json.data : [];
    return list.map(function (d) { return d && d.b64_json ? asDataUrl(d.b64_json, 'image/png') : ''; }).filter(Boolean);
  }

  // ── Gemini: image-output models via generateContent, Imagen via predict ──
  function geminiRequest(model, prompt, size, n) {
    size = normalizeSize(size);
    if (/^imagen/i.test(model)) {
      return { method: 'predict', body: { instances: [{ prompt: prompt }], parameters: { sampleCount: clampCount(n), aspectRatio: IMAGEN_ASPECT[size] } } };
    }
    return { method: 'generateContent', body: {
      contents: [{ role: 'user', parts: [{ text: prompt + '\n\n(Aspect ratio ' + aspectOf(size) + '.)' }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
    } };
  }

  function parseGemini(json) {
    var out = [];
    if (json && Array.isArray(json.predictions)) {
      json.predictions.forEach(function (p) { if (p && p.bytesBase64Encoded) { out.push(asDataUrl(p.bytesBase64Encoded, p.mimeType || 'image/png')); } });
    }
    (json && Array.isArray(json.candidates) ? json.candidates : []).forEach(function (c) {
      var parts = c && c.content && Array.isArray(c.content.parts) ? c.content.parts : [];
      parts.forEach(function (part) {
        var d = part && (part.inlineData || part.inline_data);
        if (d && d.data && /^image\//.test(d.mimeType || d.mime_type || 'image/png')) { out.push(asDataUrl(d.data, d.mimeType || d.mime_type)); }
      });
    });
    return out.filter(Boolean);
  }

  // ── SVG fallback (any chat model) ──
  var SVG_SYSTEM = 'You draw images as SVG. Reply with exactly one complete, self-contained <svg> element ' +
    '(xmlns="http://www.w3.org/2000/svg", a viewBox and width / height) and nothing else: no Markdown fences, no ' +
    'explanation. Use only shapes, paths, text, gradients, patterns, clip paths and simple filters. Never use ' +
    '<script>, event handlers, <foreignObject>, <image>, external links or fonts, url() to anything but #ids, ' +
    'or CSS @import. Make it detailed and attractive.';

  function svgUserPrompt(prompt, size, style) {
    var wh = normalizeSize(size).split('x');
    return 'Draw: ' + String(prompt || '').trim() + (style ? '\nStyle: ' + style : '') +
      '\nCanvas: width ' + wh[0] + ', height ' + wh[1] + ' (viewBox 0 0 ' + wh[0] + ' ' + wh[1] + ').';
  }

  function extractSvg(text) {
    var s = String(text || '');
    var m = /<svg[\s>][\s\S]*<\/svg>/i.exec(s);
    return m ? m[0] : '';
  }

  // Allowlist sanitizer working on the markup itself (no DOM needed, so it runs in the service worker).
  var ALLOWED = {};
  ('svg g path rect circle ellipse line polyline polygon text tspan textPath defs linearGradient radialGradient stop ' +
    'clipPath mask pattern symbol use marker title desc filter feGaussianBlur feOffset feBlend feColorMatrix ' +
    'feMerge feMergeNode feFlood feComposite feDropShadow feMorphology feTurbulence feDisplacementMap').split(' ')
    .forEach(function (t) { ALLOWED[t.toLowerCase()] = t; });
  var VOID_SAFE = /^[a-zA-Z_][-a-zA-Z0-9_:.]*$/;

  function escText(t) { return String(t).replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escAttr(v) { return String(v).replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }

  function decodeEntities(v) {
    return String(v).replace(/&#x([0-9a-f]+);?/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/&#(\d+);?/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); })
      .replace(/&colon;/gi, ':').replace(/&tab;|&newline;/gi, '');
  }

  function safeStyleValue(v) {
    var d = decodeEntities(v).replace(/\\/g, '');
    if (/expression\s*\(|javascript:|@import|behavior\s*:|-moz-binding/i.test(d)) { return null; }
    // url() only to local #ids
    var bad = false;
    d.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, function (_, q, u) { if (!/^#[\w.-]+$/.test(u.trim())) { bad = true; } return ''; });
    return bad ? null : v;
  }

  function parseAttrs(src) {
    var out = [], re = /([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g, m;
    while ((m = re.exec(src))) { out.push({ name: m[1], value: m[2] != null ? m[2] : m[3] != null ? m[3] : m[4] != null ? m[4] : '' }); }
    return out;
  }

  function cleanAttrs(tag, attrs) {
    var kept = [];
    attrs.forEach(function (a) {
      var n = a.name, ln = n.toLowerCase(), v = a.value;
      if (!VOID_SAFE.test(n) || /^on/i.test(n)) { return; }
      var dv = decodeEntities(v).replace(/[\s\u0000-\u001f]+/g, '');
      if (/(javascript|vbscript|data):/i.test(dv) && !/^(fill|stroke)$/.test(ln)) { return; }
      if (ln === 'href' || ln === 'xlink:href' || ln === 'src') {
        if (!/^#[\w.-]+$/.test(v.trim())) { return; }
      }
      if (ln === 'style' || /^(fill|stroke|filter|clip-path|mask|marker-start|marker-mid|marker-end)$/.test(ln)) {
        if (safeStyleValue(v) === null) { return; }
      }
      if (ln === 'xmlns' && v !== 'http://www.w3.org/2000/svg') { v = 'http://www.w3.org/2000/svg'; }
      if (ln.indexOf('xmlns:') === 0 && ln !== 'xmlns:xlink') { return; }
      kept.push(n + '="' + escAttr(v) + '"');
    });
    if (tag === 'svg' && !kept.some(function (k) { return /^xmlns="/.test(k); })) { kept.unshift('xmlns="http://www.w3.org/2000/svg"'); }
    return kept;
  }

  /** Rebuild the SVG keeping only allowlisted elements / attributes. Returns '' when no <svg> root is left. */
  function sanitizeSvg(svg) {
    var s = String(svg || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
      .replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '');
    var re = /<\/?([a-zA-Z][\w:.-]*)((?:\s+[^\s=\/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>/g;
    var out = [], stack = [], drop = 0, last = 0, m, sawRoot = false;
    while ((m = re.exec(s))) {
      var text = s.slice(last, m.index);
      last = re.lastIndex;
      if (!drop && stack.length && text) { out.push(escText(text.replace(/[<>]/g, ''))); }
      var closing = m[0].charAt(1) === '/';
      var name = m[1].toLowerCase().replace(/^svg:/, '');
      var selfClose = m[3] === '/';
      var allowed = ALLOWED[name];
      if (closing) {
        if (drop) { if (stack.length && stack[stack.length - 1] === '#drop:' + name) { stack.pop(); drop--; } continue; }
        if (stack.length && stack[stack.length - 1] === name) { stack.pop(); out.push('</' + allowed + '>'); }
        continue;
      }
      if (drop || !allowed || (name !== 'svg' && !stack.length)) {
        if (!selfClose && (drop || allowed || stack.length)) { stack.push('#drop:' + name); drop++; }
        continue;
      }
      if (name === 'svg') { sawRoot = true; }
      var attrs = cleanAttrs(name, parseAttrs(m[2] || ''));
      out.push('<' + allowed + (attrs.length ? ' ' + attrs.join(' ') : '') + (selfClose ? '/>' : '>'));
      if (!selfClose) { stack.push(name); }
    }
    while (stack.length) { var t = stack.pop(); if (t.indexOf('#drop:') !== 0) { out.push('</' + ALLOWED[t] + '>'); } }
    var res = out.join('');
    return sawRoot && /^<svg[\s>]/.test(res) ? res : '';
  }

  function svgDataUrl(svg) {
    var b64 = typeof btoa === 'function' ? btoa(unescape(encodeURIComponent(svg))) : Buffer.from(svg, 'utf8').toString('base64');
    return 'data:image/svg+xml;base64,' + b64;
  }

  // ── Editing an existing image (Image Studio ✨ Generate "Enhance") ──
  /** 'edit' (the image goes to the model), 'svg-edit' (the SVG source goes to the chat model) or 'regenerate'
   *  (a new image from a merged prompt) for a backend; hasSvg = the current version has SVG source. */
  function editPlan(backend, hasSvg) {
    var b = backend || {};
    if (b.kind === 'openai') { return /^gpt-image/i.test(b.model || '') ? 'edit' : 'regenerate'; }
    if (b.kind === 'gemini') { return /^imagen/i.test(b.model || '') ? 'regenerate' : 'edit'; }
    if (b.kind === 'svg') { return hasSvg ? 'svg-edit' : 'regenerate'; }
    return 'regenerate';
  }

  /** { mime, b64 } of a base64 data URL, or null. */
  function dataUrlParts(dataUrl) {
    var m = /^data:(image\/[\w.+-]+);base64,([\s\S]+)$/.exec(String(dataUrl || ''));
    return m ? { mime: m[1], b64: m[2].replace(/\s+/g, '') } : null;
  }

  /** Text for an edit request: the change first, the original description as context. */
  function editInstruction(instruction, prompt) {
    var t = String(instruction || '').trim();
    var p = String(prompt || '').trim();
    return 'Edit this image: ' + t + '. Keep everything else (subject, composition, style, colours) as it is.' +
      (p ? '\nThe image was made from this description: ' + p : '');
  }

  /** Merged prompt without AI help (fallback when the refine call fails). */
  function combinedPrompt(prompt, instruction) {
    var p = String(prompt || '').trim(), t = String(instruction || '').trim();
    if (!p) { return t; }
    if (!t) { return p; }
    return p + '\nChange: ' + t;
  }

  /** Multipart fields for OpenAI /v1/images/edits (the image itself is added as a file by the caller). */
  function openaiEditFields(model, instruction, prompt, size) {
    return { model: model, prompt: editInstruction(instruction, prompt), size: normalizeSize(size), n: '1' };
  }

  /** Gemini generateContent body that sends the image plus the change. */
  function geminiEditBody(instruction, prompt, dataUrl, size) {
    var parts = dataUrlParts(dataUrl);
    if (!parts) { return null; }
    return {
      contents: [{ role: 'user', parts: [
        { inlineData: { mimeType: parts.mime, data: parts.b64 } },
        { text: editInstruction(instruction, prompt) + '\n\n(Aspect ratio ' + aspectOf(size) + '.)' }
      ] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
    };
  }

  var SVG_EDIT_SYSTEM = 'You edit SVG drawings. You get an SVG and a requested change. Apply the change and keep ' +
    'everything else as it is. Reply with exactly one complete, self-contained <svg> element and nothing else: no ' +
    'Markdown fences, no explanation. Never use <script>, event handlers, <foreignObject>, <image>, external links ' +
    'or fonts, url() to anything but #ids, or CSS @import.';

  function svgEditUserPrompt(svg, instruction, size) {
    var wh = normalizeSize(size).split('x');
    return 'Change: ' + String(instruction || '').trim() + '\nCanvas: width ' + wh[0] + ', height ' + wh[1] +
      '.\n\nCurrent SVG:\n' + String(svg || '');
  }

  var api = {
    SIZES: SIZES, STYLES: STYLES, DEFAULTS: DEFAULTS, normalizeSize: normalizeSize, clampCount: clampCount, aspectOf: aspectOf,
    copilotImageModel: copilotImageModel, pickBackend: pickBackend, openaiBody: openaiBody, parseOpenAI: parseOpenAI,
    geminiRequest: geminiRequest, parseGemini: parseGemini, SVG_SYSTEM: SVG_SYSTEM, svgUserPrompt: svgUserPrompt,
    extractSvg: extractSvg, sanitizeSvg: sanitizeSvg, svgDataUrl: svgDataUrl,
    editPlan: editPlan, dataUrlParts: dataUrlParts, editInstruction: editInstruction, combinedPrompt: combinedPrompt,
    openaiEditFields: openaiEditFields, geminiEditBody: geminiEditBody, SVG_EDIT_SYSTEM: SVG_EDIT_SYSTEM,
    svgEditUserPrompt: svgEditUserPrompt
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (root && !root.SNEImageGen) { root.SNEImageGen = api; }
})(typeof self !== 'undefined' ? self : this);
