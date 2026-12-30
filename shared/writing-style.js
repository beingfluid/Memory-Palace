/**
 * ✍ Humanised writing — our own style rules for text the AI writes for a person: chat and agent answers, every prose
 * AI task (summaries, explanations, release notes, card answers, page chats …), translations and transcript
 * formatting. Pure: no chrome.*, no network. Also `module.exports` for the tests.
 *
 * The rules are written in our own words. Inspiration (nothing copied):
 *   - blader/humanizer (MIT, © 2025 Siqi Chen, https://github.com/blader/humanizer)
 *   - Matt-Payne/content-humanizer (MIT, © 2025 Siqi Chen; the marketing-content variant of blader/humanizer)
 *   - Aboudjem/humanizer-skill (MIT, © 2026 Adam Boudjemaa): "flag clusters, not single tells", chat framing,
 *     teaser hooks, reasoning scaffolding, vague list openers, keeping technical terms unvaried
 *   - smykla-skalski/sai "humanize" skill (MIT, © 2025 Smykla Skalski), listed on
 *     https://mcpmarket.com/tools/skills/humanize-ai-writing-1 (that page: "© 2026 MCP Market. All rights reserved.")
 *   - OneAway "Humanizer" page (https://oneaway.io/skills/humanizer: "© 2026 OneAway Growth Studio. All rights
 *     reserved."; its terms forbid reproduction) — ideas only, nothing of it is used or bundled
 *   - all of them build on Wikipedia's "Signs of AI writing" (WikiProject AI Cleanup)
 * The four MIT skills are also bundled unchanged as imported Knowledge (libs/knowledge/NOTICE.md), for the chat agent.
 *
 *   normalize(settings)            → {humanize: bool (default true), level: 'light'|'strong' (default 'light')}
 *   VARIANTS                       → ['prose', 'translation', 'transcript']
 *   block(variant, level)          → the instruction block for that variant (starts with MARKER)
 *   classify(id, def)              → {cls: 'prose'|'translation'|'transcript'|'excluded', reason, byRequest?} for one
 *                                    resolved SNE_AI_TASK entry — every task gets exactly one class and a reason
 *   forPayload(id, def, payload)   → the variant for one run ('' = none); by-request tasks (studio-skill) decide from
 *                                    the request (Markdown-output skills only)
 *   variantOf(kind)                → the variant for a caller kind ('chat', 'agent', 'prose', 'translation',
 *                                    'transcript' …) or '' (inline completions, code, JSON, SQL, diagrams, OCR, commands)
 *   isStructuredPrompt(s)          → a prompt that asks for a format a caller parses (JSON, code only, FIND / REPLACE …)
 *   withStyle(system, settings, kind) → system + the right block when on (never twice)
 *   checkText(text)                → [{id, label, count, examples}] local AI-writing tells (QA / tests; nothing sent)
 */
(function (root) {
  'use strict';

  var MARKER = '## Writing style';
  var LEVELS = ['light', 'strong'];
  var VARIANTS = ['prose', 'translation', 'transcript', 'fields'];

  // ── The instruction blocks (our own words) ──
  var FORMAT_FIRST = 'When the request, the task or a tool asks for code, JSON, a table, a fixed template, placeholders, ' +
    'a quoted value or any other exact format, follow that format exactly; these style rules only shape the free prose.';
  var FACTS = 'Never change facts to sound better: keep code, numbers, dates, names, record numbers, table and field names, ' +
    'error messages, commands, links and quotes exactly as they are. Clear writing never means simpler facts.';

  var PROSE = [
    FORMAT_FIRST,
    FACTS,
    'Lead with the answer or the result, then the reasons or the steps. Skip openers and closers: no "Great question", ' +
      '"Certainly!", "Sure, here is…", "I hope this helps", "Let me know if…", "In conclusion" or a closing recap of what you just said.',
    'Start with the content itself: no meta-commentary ("In this answer I will…", "Let me walk you through…", "Here\'s ' +
      'what you need to know"), no thinking-out-loud scaffolding ("Let me think", "First, I\'ll…") and no teaser hooks ' +
      '("The catch?", "Here\'s the thing."). Don\'t announce a vague list ("There are several ways to…"); give the specific answer.',
    'Use plain, specific words. Avoid stock AI vocabulary such as delve, tapestry, seamless, robust, leverage, ' +
      'utilize, harness, unlock, elevate, pivotal, crucial, vital, landscape, realm, testament, game-changer, ' +
      'cutting-edge and "plays a key role"; write "use", "is", "has", "helps" instead of "serves as", "boasts", "empowers".',
    'State a point directly instead of staging it: no "not just X but Y" / "it\'s not X, it\'s Y" contrasts unless ' +
      'someone really believes X, no one-line dramatic closers, no "It\'s important to note that" or "It\'s worth mentioning".',
    'Say each thing once: no "In other words" / "Put simply" restatements, and don\'t argue against objections nobody raised.',
    'Don\'t force lists of three, don\'t pile up synonyms, and don\'t inflate ordinary facts into something pivotal or ' +
      'groundbreaking. Prefer one concrete example (a field, a record, a line of code) over an abstract statement.',
    'Keep technical terms consistent: repeat the exact name of a field, table, API or setting instead of varying it for elegance.',
    'Hedge once, where the uncertainty really is ("probably", "the log doesn\'t show"), not in every sentence.',
    'Prefer active voice and say who does what ("the business rule sets the state", not "the state is set").',
    'Keep formatting in proportion: a short answer is a few plain sentences without headings; bold only the one or two ' +
      'things the reader must not miss; no decorative emoji; use bullets for real lists or steps, not for every sentence.',
    'Use em dashes rarely; commas, colons, parentheses or a new sentence usually read better.'
  ];
  var PROSE_STRONG = [
    'Vary sentence length on purpose: mix short sentences with longer ones so the text doesn\'t march in one rhythm.',
    'Write like a capable colleague explaining it at the desk: contractions are fine, use "you" for the reader, and ' +
      'give your honest view when one is asked for.',
    'Before you finish, reread the answer once and remove any sentence that only repeats an earlier one or adds no new information.'
  ];

  // Structured answers (JSON, tables, plans a caller parses): only the free text meant for a person is restyled
  var FIELDS = [
    'The answer has a required format (JSON, a table, a list a program reads): keep every key, id, value a program uses, ' +
      'its order and the format itself exactly as asked. These rules apply only to the free text inside it that a person ' +
      'reads (summaries, explanations, reasons, descriptions, messages, notes, titles, suggestions).',
    FACTS,
    'Write that text plainly and specifically: lead with the point, no openers or closers, no meta-commentary, no stock AI ' +
      'vocabulary (delve, seamless, robust, leverage, utilize, pivotal, crucial, landscape …), no "not just X but Y" staging, ' +
      'no filler such as "It\'s important to note", one hedge only where the uncertainty really is, active voice, the exact ' +
      'names of fields / tables / APIs, and no decorative emoji.'
  ];

  var TRANSLATION = [
    'Translate into natural, idiomatic, fluent wording a native speaker of the target language would write: no ' +
      'word-for-word phrasing, no stiff calques, the register of the original (formal stays formal, casual stays casual).',
    'Keep the meaning complete and exact: add nothing, leave nothing out, no summaries, no translator\'s notes, no ' +
      'comments, no "Here is the translation".',
    'Keep exactly as they are: names, numbers, dates, units, codes, product and ServiceNow terms, field / table names, ' +
      'links, placeholders such as [name] or {{x}}, timestamps such as [1:23], Markdown markers, line and paragraph breaks.',
    FORMAT_FIRST
  ];
  var TRANSCRIPT = [
    'Format the spoken words as clean, readable text: natural punctuation, full sentences, capital letters and ' +
      'paragraph breaks where the speaker changes topic.',
    'Keep the meaning of every spoken sentence and its order: never summarise, shorten, reorder or drop content, and ' +
      'never add words the speaker did not say. Spoken fillers ("um", "uh") and false starts may go.',
    'Keep timestamps such as [1:23], names, numbers, technical terms and quotes exactly.',
    'No commentary, headings or notes around the text.',
    FORMAT_FIRST
  ];

  function normalize(s) {
    s = s && typeof s === 'object' ? s : {};
    return { humanize: s.humanize !== false, level: LEVELS.indexOf(s.level) >= 0 ? s.level : 'strong' };
  }

  function block(variant, level) {
    var v = VARIANTS.indexOf(variant) >= 0 ? variant : 'prose';
    var rules = v === 'translation' ? TRANSLATION : v === 'transcript' ? TRANSCRIPT : v === 'fields' ? FIELDS
      : PROSE.concat(level === 'strong' ? PROSE_STRONG : []);
    var title = v === 'translation' ? ' (translation)' : v === 'transcript' ? ' (transcript)'
      : v === 'fields' ? ' (text inside a structured answer)' : ' (prose)';
    return MARKER + title + '\n' + rules.map(function (r) { return '- ' + r; }).join('\n');
  }

  // ── Which callers get which variant ──
  var KIND_VARIANT = { chat: 'prose', agent: 'prose', prose: 'prose', 'prose-task': 'prose', rewrite: 'prose',
    translation: 'translation', transcript: 'transcript', fields: 'fields', structured: 'fields' };
  /** Never for: inline / ghost completions, code, JSON, SQL, diagrams, OCR, commands, anything structured. */
  function variantOf(kind) { return KIND_VARIANT[String(kind || '')] || ''; }

  // A prompt that asks for a format a caller parses, or for only code / a diagram / a data format
  // (mentions of a format — "explain this JSON", "the encoded query" — don't count; only requests for one)
  var STRUCTURED_RE = new RegExp([
    'json (?:object|array|block|only|with the keys)', '(?:reply|respond|answer|return)(?: only)? (?:with |in )?(?:one |a |valid |strict )?json',
    'valid json', 'only json', '```json', '"[a-z_]+"\\s*:', '\\{\\s*"', 'part=', 'csv block', '\\bas csv\\b', 'tab-separated',
    '@startuml', 'digraph\\b', 'mxgraph', '<svg',
    'only (?:the |one )?(?:code|lines|new lines|script|query|sql|css|command|dot|edit blocks|its replacement)\\b', 'only one ```',
    'one line per', 'exactly one line', 'a single line', 'one word only'
  ].join('|'), 'i');
  var EDIT_MARKERS_RE = /<<<<<<< FIND|>>>>>>> REPLACE|=======/;   // case-sensitive: FIND / REPLACE edit blocks
  // Output that is code / a diagram / a query: never restyled (a structured answer that is NOT code gets the 'fields' block)
  var CODE_OUT_RE = new RegExp([
    'part=', '@startuml', 'digraph\\b', 'mxgraph', '<svg',
    'only (?:the |one )?(?:code|lines|new lines|script|query|sql|css|command|dot|edit blocks|its replacement)\\b', 'only one ```'
  ].join('|'), 'i');
  // Families whose output is code or an edited document
  var EDIT_FAMILIES = { fix: true, modify: true, 'code-change': true };
  // Ids whose output must stay exact or is not prose, whatever their prompt says
  var EXCLUDE_IDS = [
    [/^ocr-|-ocr\b|ocr-layout/i, 'OCR must stay exact'],
    [/inline|ghost|complete$/i, 'inline completion'],
    [/^terminal-(?:command|shell|code|fix|functions|pipe)|^terminal-sn-(?:script|command)/i, 'terminal command / code output'],
    [/^sql-(?!explain|results-explain|error-explain|review|describe|chat|tutor)/i, 'SQL output'],
    [/^query-|^list-query$|-query-build$/i, 'query / code output'],
    [/^json-(?:script|parse|generate|modify)$/i, 'JSON / code the caller loads'],
    [/^ng-(?:widget-generate|widget-modify|fix-error|page-generate|app-generate)$/i, 'AngularJS widget code the builder loads'],
    [/(?:^|-)(?:dot|plantuml|graphviz|drawio|mermaid|svg|uml|diagram|mindmap)(?:-|$)|^app-architecture-(?:sequence|activity)$/i, 'diagram output'],
    [/mdspec|-spec$|^deck-(?:generate|command|slide-spec|slide-designs|template|theme|theme-gen)$/i, 'a spec / plan a builder parses'],
    [/^code-(?!explain|review|ask)|-code$|-script$|snippet|regex|css|^bgscript-(?:write|testdata|rollback)$|-snow-rest$/i, 'code output'],
    [/image-(?:prompt|edit)|prompt-refine|-prompts$/i, 'a prompt for another model'],
    [/commit|-title$|name-suggest/i, 'short label / commit text'],
    [/^humanize-text$/i, 'already the humanising rewrite']
  ];

  function isStructuredPrompt(s) { s = String(s || ''); return STRUCTURED_RE.test(s) || EDIT_MARKERS_RE.test(s); }
  function isTranslation(id, def) { return def.family === 'translate' || /translat/i.test(String(id || '')); }
  function isTranscript(id) { return /transcri|dictation|caption-clean/i.test(String(id || '')); }

  /**
   * One class per resolved task entry {system, family?, slots?}: 'prose' | 'translation' | 'transcript' | 'excluded',
   * always with a reason. Structured / code / exact outputs are excluded first, so no style ever reaches them.
   */
  // Tasks whose output format comes with each request: prose only when that request asks for Markdown
  var BY_REQUEST = {
    'studio-skill': { reason: 'AI Studio skill: prose when the skill answers in Markdown, excluded for JSON-output skills',
      prose: function (text) { return /answer in markdown/i.test(text) && !/return only json/i.test(text); } }
  };

  function classify(id, def) {
    if (!def || typeof def.system !== 'string' || !def.system) { return { cls: 'excluded', reason: 'no prompt' }; }
    if (BY_REQUEST[id]) { return { cls: 'prose', reason: BY_REQUEST[id].reason, byRequest: true }; }
    var s = def.slots || {};
    if (s.codeOnly || s.selected) { return { cls: 'excluded', reason: 'code-only contract' }; }
    for (var i = 0; i < EXCLUDE_IDS.length; i++) {
      if (EXCLUDE_IDS[i][0].test(String(id || ''))) { return { cls: 'excluded', reason: EXCLUDE_IDS[i][1] }; }
    }
    if (EDIT_FAMILIES[def.family]) { return { cls: 'excluded', reason: 'code / document edit' }; }
    var sys = def.system;
    if (EDIT_MARKERS_RE.test(sys)) { return { cls: 'excluded', reason: 'FIND / REPLACE edit blocks' }; }
    if (CODE_OUT_RE.test(sys) && !isTranslation(id, def) && !isTranscript(id)) { return { cls: 'excluded', reason: 'code / diagram / query output' }; }
    var structured = STRUCTURED_RE.test(sys);
    if (isTranslation(id, def)) {
      // the translation block starts with "follow the requested format exactly", so JSON translations get it too
      return { cls: 'translation', reason: /json|"[a-z_]+"\s*:|\{\s*"/i.test(sys) ? 'translation inside a parsed format (kept exactly)' : 'translation' };
    }
    if (isTranscript(id)) {
      return { cls: 'transcript', reason: /json|"[a-z_]+"\s*:|\{\s*"/i.test(sys) ? 'transcript inside a parsed format (kept exactly)' : 'transcript / dictation cleanup' };
    }
    // structured answers: the format stays exact, only the free text a person reads inside it is restyled
    if (structured || s.jsonOnly) { return { cls: 'fields', reason: 'structured answer: free text inside it restyled, format exact' }; }
    return { cls: 'prose', reason: def.family ? 'prose family ' + def.family : 'prose answer' };
  }

  /**
   * The variant for one SNE_AI_TASK run: classify(id, def), then for by-request tasks the request itself decides
   * (payload.input + payload.question). → 'prose' | 'translation' | 'transcript' | ''.
   */
  function forPayload(id, def, payload) {
    var c = classify(id, def);
    if (c.cls === 'excluded') { return ''; }
    if (c.byRequest) {
      var p = payload || {};
      return BY_REQUEST[id].prose(String(p.input == null ? '' : p.input) + '\n' + String(p.question || '')) ? 'prose' : '';
    }
    return c.cls;
  }

  /** system + the block of the caller's kind when the setting is on (never twice; '' kind = unchanged). */
  function withStyle(system, settings, kind) {
    var st = normalize(settings);
    var sys = String(system == null ? '' : system);
    var v = VARIANTS.indexOf(kind) >= 0 ? kind : variantOf(kind);
    if (!st.humanize || !v || sys.indexOf(MARKER) >= 0) { return sys; }
    return (sys ? sys + '\n\n' : '') + block(v, st.level);
  }

  // ── Local check: AI-writing tells in a text (for tests / QA; never sent anywhere) ──
  var TELLS = [
    { id: 'opener', label: 'Chatbot opener', re: /(^|\n)\s*(great question|certainly!|absolutely!|sure[,!] here(?:'s| is)|of course!|i'd be happy to|what a great)/gi },
    { id: 'closer', label: 'Chatbot closer', re: /(i hope this helps|let me know if you (?:have|need)|feel free to (?:ask|reach out)|happy to help|in conclusion|to sum up|in summary,)/gi },
    { id: 'ai-word', label: 'Stock AI vocabulary', re: /\b(delv(?:e|es|ing)|tapestry|seamless(?:ly)?|robust|leverag(?:e|es|ing)|utiliz(?:e|es|ing)|harness(?:es|ing)?|unlock(?:s|ing)?|elevat(?:e|es|ing)|pivotal|testament|realm|multifaceted|interplay|landscape|game[- ]changer|cutting[- ]edge|ever[- ]evolving|embark|navigat(?:e|ing) the complexities)\b/gi },
    { id: 'not-x-but-y', label: '"Not just X, but Y" contrast', re: /\b(not (?:just|only|merely) [^.;!?\n]{1,80}?,? but(?: also)?\b|it'?s not [^.;!?\n]{1,60}?[,;—–-]+ it'?s\b)/gi },
    { id: 'filler', label: 'Filler phrase', re: /\b(it(?:'s| is) (?:important|worth|crucial) to (?:note|mention|remember)|it should be noted|needless to say|at the end of the day|when it comes to)\b/gi },
    { id: 'inflation', label: 'Inflated significance', re: /\b(plays? a (?:key|crucial|pivotal|vital) role|serves as a testament|stands as a|marks a significant|a significant milestone)\b/gi },
    { id: 'hedge-stack', label: 'Stacked hedging', re: /\b(?:might|may|could) (?:potentially|possibly|perhaps)\b|\b(?:perhaps|possibly) (?:might|may|could)\b/gi },
    { id: 'meta', label: 'Chat framing / meta-commentary', re: /\b(let me walk you through|here(?:'s| is) what you need to know|in this (?:article|answer|post|guide),? (?:we|I)(?:'ll| will)|let'?s dive in|without further ado)\b/gi },
    { id: 'hook', label: 'Teaser hook', re: /(^|[\s(])(the catch\?|the kicker\?|here'?s the thing[.:]|sound familiar\?|the (?:brutal|honest) truth\?)/gi },
    { id: 'reasoning-leak', label: 'Reasoning scaffolding left in', re: /(^|\n)\s*(let me think|breaking this down|first, i(?:'ll| will) )/gi },
    { id: 'hedged-opener', label: 'Vague list announcement', re: /\bthere are (?:several|a few|many|various|a number of) (?:ways|things|factors|options|reasons|approaches) (?:to|you can|that)\b/gi },
    { id: 'treadmill', label: 'Restatement filler', re: /(^|[.!?]\s+)(in other words|put simply|simply put|that is to say|essentially),/gi },
    { id: 'phantom-rebuttal', label: 'Rebuttal of an objection nobody raised', re: /\b(while some (?:might|may) argue|one might (?:object|argue) that|it would be easy to dismiss)\b/gi },
    { id: 'chat-markup', label: 'Chatbot citation markup', re: /(citeturn\d|contentReference\[oaicite|oai_citation|utm_source=(?:chatgpt|openai|copilot))/gi }
  ];

  function countWords(t) { var m = String(t || '').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu); return m ? m.length : 0; }

  function checkText(text) {
    var t = String(text || '');
    // code is never judged: drop fenced blocks and inline code first
    var prose = t.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ');
    var out = [];
    TELLS.forEach(function (tell) {
      var m = prose.match(tell.re);
      if (m && m.length) {
        var ex = [];
        m.forEach(function (x) { x = x.trim(); if (x && ex.indexOf(x) < 0 && ex.length < 5) { ex.push(x); } });
        out.push({ id: tell.id, label: tell.label, count: m.length, examples: ex });
      }
    });
    // em dashes: more than one per 60 words (and at least 3) reads as a tell
    var words = countWords(prose);
    var dashes = (prose.match(/—/g) || []).length;
    if (dashes >= 3 && dashes > words / 60) {
      out.push({ id: 'em-dash', label: 'Many em dashes', count: dashes, examples: [dashes + ' em dashes in ' + words + ' words'] });
    }
    // rule of three: "A, B, and C" groups, flagged only when they repeat (one triad is how people write too)
    var triads = prose.match(/\b[\w-]+, [\w-]+,? and [\w-]+\b/gi) || [];
    if (triads.length >= 3) {
      out.push({ id: 'rule-of-three', label: 'Repeated groups of three', count: triads.length, examples: triads.filter(function (x, i) { return i < 5; }) });
    }
    return out;
  }

  var api = { MARKER: MARKER, LEVELS: LEVELS, VARIANTS: VARIANTS, normalize: normalize, block: block, variantOf: variantOf,
    classify: classify, forPayload: forPayload, isStructuredPrompt: isStructuredPrompt, withStyle: withStyle, checkText: checkText, TELLS: TELLS };
  root.SNEWritingStyle = api;
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
})(typeof self !== 'undefined' ? self : this);
