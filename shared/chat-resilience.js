/**
 * SNEChatResilience — pure helpers (no chrome.*, no network) for the chat and the agent:
 *
 *   finishReason(json) → the provider's stop / finish reason in a stream chunk or reply ('' if none)
 *     OpenAI / Copilot choices[0].finish_reason, Anthropic stop_reason / message_delta.delta.stop_reason,
 *     Gemini candidates[0].finishReason, Ollama done_reason
 *   isCutOff(reason) → true for 'length' / 'max_tokens' / 'MAX_TOKENS' (the answer hit the output limit)
 *   joinContinuation(prev, next) → prev + next without the repeated overlap or a re-opened ``` fence
 *   continuePrompt() → the user turn that asks the model to carry on exactly where it stopped
 *   failoverDecision({ status, message, kind }) → { failover, reason }
 *   nextModel(current, backups, tried) → the next backup model id or ''
 *   snippet helpers: escapeSnippet, detectLanguage, triggerFrom, uniqueTrigger, buildSnippet, addSnippet
 */
(function (root) {
  'use strict';

  // ── Finish reasons ──
  function finishReason(json) {
    if (!json || typeof json !== 'object') { return ''; }
    var ch = Array.isArray(json.choices) && json.choices[0];
    if (ch && ch.finish_reason) { return String(ch.finish_reason); }
    if (json.type === 'message_delta' && json.delta && json.delta.stop_reason) { return String(json.delta.stop_reason); }
    if (json.stop_reason) { return String(json.stop_reason); }
    var c = Array.isArray(json.candidates) && json.candidates[0];
    if (c && c.finishReason) { return String(c.finishReason); }
    if (json.done_reason) { return String(json.done_reason); }
    return '';
  }

  function isCutOff(reason) { return /^(length|max_tokens|max_output_tokens)$/i.test(String(reason || '').trim()); }

  // ── Continuations ──
  function fenceCount(text) {
    var n = 0;
    String(text || '').split('\n').forEach(function (l) { if (/^\s*(```|~~~)/.test(l)) { n++; } });
    return n;
  }

  /** Append a continuation: drop text the model repeated from the end of prev, and a ``` fence it re-opened. */
  function joinContinuation(prev, next) {
    prev = String(prev || '');
    next = String(next || '');
    if (!prev) { return next; }
    if (!next) { return prev; }
    var insideCode = fenceCount(prev) % 2 === 1;
    if (insideCode) {
      // "```js\n…" at the start of the continuation re-opens the block we are already in
      var m = /^\s*(```|~~~)[\w+-]*[ \t]*\r?\n/.exec(next);
      if (m) { next = next.slice(m[0].length); }
    } else {
      next = next.replace(/^\s*(?:(?:Continuing|Continued|Here is the rest)[^\n]{0,60}[:.]\s*\n)/i, '');
    }
    // Overlap: the model often repeats the last few words / lines
    var maxK = Math.min(prev.length, next.length, 600);
    for (var k = maxK; k >= 12; k--) {
      if (prev.slice(-k) === next.slice(0, k)) { next = next.slice(k); break; }
    }
    // Inside code, a part that ends a statement and one that starts a new one belong on separate lines
    if (insideCode && /[;{}]$/.test(prev) && /^[A-Za-z_$\/}@#]/.test(next)) { next = '\n' + next; }
    return prev + next;
  }

  function continuePrompt() {
    return 'Your previous answer was cut off because it reached the output length limit. Continue EXACTLY where it stopped: ' +
      'do not repeat anything, do not start over, no preamble or summary. If you stopped inside a code block, continue the code ' +
      'directly (do not open a new ``` fence) and close the block when the code is done.';
  }

  // ── Failover ──
  function statusOf(o) {
    if (o && Number(o.status)) { return Number(o.status); }
    var m = /\bAPI (\d{3})\b/.exec(String(o && o.message || ''));
    return m ? Number(m[1]) : 0;
  }

  /**
   * Should a failed request be retried with a backup model?
   * Yes: timeouts / no progress, network errors, 408 / 409 / 429 / 5xx, provider-side "overloaded / unavailable".
   * No: Stop, our own bad request (other 4xx), missing sign-in / key, context too long (that needs compacting).
   */
  function failoverDecision(o) {
    o = o || {};
    var msg = String(o.message || '');
    if (o.kind === 'cancelled' || /cancel+ed by user|^cancel+ed$/i.test(msg)) { return { failover: false, reason: 'cancelled' }; }
    if (o.kind === 'timeout') { return { failover: true, reason: 'no response for ' + Math.round((o.ms || 15000) / 1000) + ' s' }; }
    if (/context[ _-]?(length|window)|maximum context|too many tokens|prompt is too long|input is too long|context_length_exceeded/i.test(msg)) {
      return { failover: false, reason: 'context too long' };
    }
    if (/not authenticated|no api key|sign in|api key not|unauthori[sz]ed|invalid api key/i.test(msg) && !/\b5\d\d\b/.test(msg)) {
      return { failover: false, reason: 'sign-in / key' };
    }
    var st = statusOf(o);
    if (st === 408 || st === 409 || st === 429 || st >= 500) { return { failover: true, reason: st === 429 ? 'rate limited (429)' : 'provider error ' + st }; }
    if (st >= 400) { return { failover: false, reason: 'request error ' + st }; }
    if (/failed to fetch|networkerror|network error|err_|econn|etimedout|socket|timed out|timeout|port disconnected|load failed/i.test(msg)) {
      return { failover: true, reason: 'network error' };
    }
    if (/overloaded|unavailable|try again later|capacity|temporarily|internal error|server error|no answer from/i.test(msg)) {
      return { failover: true, reason: 'provider error' };
    }
    return { failover: false, reason: '' };
  }

  function nextModel(current, backups, tried) {
    tried = tried || [];
    var list = Array.isArray(backups) ? backups : [];
    for (var i = 0; i < list.length; i++) {
      var m = String(list[i] || '').trim();
      if (m && m !== current && tried.indexOf(m) < 0) { return m; }
    }
    return '';
  }

  // ── Snippets (sne_custom_snippets: [{ label, detail, insertText, ... }], Monaco snippet syntax) ──
  /** Plain code → Monaco snippet text ($, } and \ are special there). */
  function escapeSnippet(code) { return String(code || '').replace(/\\/g, '\\\\').replace(/\$/g, '\\$').replace(/\}/g, '\\}'); }

  function detectLanguage(code, hint) {
    var h = String(hint || '').toLowerCase();
    var MAP = { js: 'javascript', javascript: 'javascript', glide: 'javascript', ts: 'typescript', typescript: 'typescript', json: 'json',
      html: 'html', xml: 'xml', css: 'css', scss: 'scss', sql: 'sql', yaml: 'yaml', yml: 'yaml', dot: 'dot', graphviz: 'dot',
      plantuml: 'plantuml', puml: 'plantuml', md: 'markdown', markdown: 'markdown', py: 'python', python: 'python', sh: 'shell', bash: 'shell' };
    if (MAP[h]) { return MAP[h]; }
    var s = String(code || '').trim();
    if (/^@start(uml|mindmap|gantt|json)/i.test(s)) { return 'plantuml'; }
    if (/^(strict\s+)?(di)?graph\b[^{]*\{/i.test(s)) { return 'dot'; }
    if (/^[{[]/.test(s)) { try { JSON.parse(s); return 'json'; } catch (_) { /* not JSON */ } }
    if (/^</.test(s)) { return /^<\?xml|<j:jelly|<\/?[a-z]+:[a-z]/i.test(s) ? 'xml' : 'html'; }
    if (/^(openapi|swagger)\s*:/m.test(s)) { return 'yaml'; }
    if (/^[.#@a-z][^{]*\{[^}]*:[^}]*\}/i.test(s) && !/function|var |let |const /.test(s)) { return 'css'; }
    if (/^\s*(select|insert|update|delete)\s/i.test(s)) { return 'sql'; }
    return 'javascript';
  }

  /** Name → a short trigger the user types in the editor (letters / digits / _ / -). */
  function triggerFrom(name) {
    var words = String(name || '').replace(/[^A-Za-z0-9 _-]+/g, ' ').trim().split(/[\s_-]+/).filter(Boolean);
    if (!words.length) { return 'snippet'; }
    var t = words[0].charAt(0).toLowerCase() + words[0].slice(1) + words.slice(1, 5).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join('');
    return t.slice(0, 40); // cap-ok: identifier (snippet trigger)
  }

  function uniqueTrigger(trigger, list) {
    var used = {};
    (list || []).forEach(function (s) { if (s && s.label) { used[String(s.label).toLowerCase()] = true; } });
    var base = String(trigger || 'snippet'), t = base, n = 2;
    while (used[t.toLowerCase()]) { t = base + n++; }
    return t;
  }

  function buildSnippet(o) {
    o = o || {};
    var trigger = String(o.trigger || '').trim().replace(/\s+/g, '') || triggerFrom(o.name);
    var name = String(o.name || '').trim() || trigger;
    var desc = String(o.description || '').trim();
    var rec = {
      label: trigger,
      detail: desc ? name + ' — ' + desc : name,
      insertText: escapeSnippet(o.code),
      name: name,
      description: desc,
      language: o.language || detectLanguage(o.code),
      source: 'ai',
      createdAt: o.at || Date.now()
    };
    if (o.scope) { rec.scope = String(o.scope).trim(); }
    return rec;
  }

  /** mode: 'replace' (same trigger) | 'keep' (save under a new trigger). → { list, record, replaced } */
  function addSnippet(list, rec, mode) {
    var out = Array.isArray(list) ? list.slice() : [];
    var idx = -1;
    out.forEach(function (s, i) { if (s && String(s.label).toLowerCase() === String(rec.label).toLowerCase()) { idx = i; } });
    if (idx >= 0 && mode === 'replace') { out[idx] = rec; return { list: out, record: rec, replaced: true }; }
    if (idx >= 0) { rec = Object.assign({}, rec, { label: uniqueTrigger(rec.label, out) }); }
    out.push(rec);
    return { list: out, record: rec, replaced: false };
  }

  var api = {
    finishReason: finishReason, isCutOff: isCutOff, joinContinuation: joinContinuation, continuePrompt: continuePrompt,
    fenceCount: fenceCount, failoverDecision: failoverDecision, nextModel: nextModel,
    escapeSnippet: escapeSnippet, detectLanguage: detectLanguage, triggerFrom: triggerFrom, uniqueTrigger: uniqueTrigger,
    buildSnippet: buildSnippet, addSnippet: addSnippet,
    AUTO_CONTINUE_MAX: 5, FAILOVER_SILENCE_MS: 15000
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (root && !root.SNEChatResilience) { root.SNEChatResilience = api; }
})(typeof self !== 'undefined' ? self : this);
