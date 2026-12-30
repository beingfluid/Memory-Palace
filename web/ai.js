/**
 * ✨ AI for the website: the visitor's own API key or GitHub token, sent from this browser straight to the chosen provider.
 * The prompts are the task packs in web/tasks/. Adds the "🔑 AI key" button to the page header. Loaded last.
 */
(function () {
  'use strict';
  var SETTINGS = 'mp:web-ai', KEY = 'mp:web-ai-key';
  var PROVIDERS = {
    copilot: { label: 'GitHub Copilot', base: 'https://api.githubcopilot.com' },
    openai: { label: 'OpenAI', base: 'https://api.openai.com/v1' },
    anthropic: { label: 'Anthropic (Claude)', base: 'https://api.anthropic.com/v1' },
    gemini: { label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai' },
    openrouter: { label: 'OpenRouter', base: 'https://openrouter.ai/api/v1' },
    custom: { label: 'Other OpenAI-compatible server', base: '' }
  };
  var SETUP = 'Set up AI first: press 🔑 AI key at the top right.';
  var COPILOT_MODEL = 'gpt-4.1';
  var HINT = 'Use your own API key. It goes from this browser straight to the provider you pick, and the provider bills you. Nothing passes through this website.';
  var COPILOT_HINT = 'Uses your own Copilot plan. Create a fine-grained token with only the account permission "Copilot Requests" and no repository access (classic tokens do not work). It goes from this browser straight to GitHub.';

  // ── tasks ──
  var PACK = {
    SN: 'You are an expert ServiceNow developer and architect. Documentation comments in ServiceNow code are SNDoc, never JSDoc. ',
    CODE_ONLY: ' Reply with only the code in one fenced code block, no explanation before or after it.',
    SELECTED: ' When the input has a SELECTED CODE part, work on that part only and return only its replacement, with the same indentation; use the whole script just to understand it.',
    JSON_ONLY: ' Reply with only one JSON object in a ```json fenced block, nothing else.',
    DECK_BRIEF_TYPES: '', DECK_DESIGN: ''
  };
  var TASKS = {};
  (window.SNE_TASK_PACKS || []).forEach(function (pack) { Object.assign(TASKS, pack(PACK)); });
  if (window.SNETaskFamilies) { window.SNETaskFamilies.resolve(TASKS, PACK); }

  // ── settings ──
  function stored(area, key) { try { return area.getItem(key) || ''; } catch (e) { return ''; } }
  function load() {
    var s = {};
    try { s = JSON.parse(stored(localStorage, SETTINGS) || '{}'); } catch (e) { s = {}; }
    var provider = PROVIDERS[s.provider] ? s.provider : 'copilot';
    var model = s.model || (provider === 'copilot' ? COPILOT_MODEL : '');
    return { provider: provider, model: model, baseUrl: s.baseUrl || '', remember: !!s.remember,
      key: stored(sessionStorage, KEY) || stored(localStorage, KEY) };
  }
  function save(s) {
    try {
      localStorage.setItem(SETTINGS, JSON.stringify({ provider: s.provider, model: s.model, baseUrl: s.baseUrl, remember: s.remember }));
      sessionStorage.removeItem(KEY);
      localStorage.removeItem(KEY);
      if (s.key) { (s.remember ? localStorage : sessionStorage).setItem(KEY, s.key); }
    } catch (e) { /* storage blocked */ }
  }
  function baseOf(s) {
    if (s.provider !== 'custom') { return PROVIDERS[s.provider].base; }
    var u = String(s.baseUrl || '').trim().replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '');
    var url;
    try { url = new URL(u); } catch (e) { throw new Error('Give the server address, for example https://example.com/v1'); }
    var local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) { throw new Error('The server address must use https (http only for localhost).'); }
    return u;
  }
  function headers(s) {
    var h = { 'Content-Type': 'application/json' };
    if (s.provider === 'anthropic') {
      h['x-api-key'] = s.key;
      h['anthropic-version'] = '2023-06-01';
      h['anthropic-dangerous-direct-browser-access'] = 'true';
    } else if (s.key) {
      h.Authorization = 'Bearer ' + s.key;
    }
    return h;
  }
  function request(url, init) {
    return fetch(url, Object.assign({ credentials: 'omit', referrerPolicy: 'no-referrer' }, init)).then(function (r) {
      return r.text().then(function (body) {
        var data = null;
        try { data = JSON.parse(body); } catch (e) { data = null; }
        if (!r.ok) {
          var err = data && data.error;
          var msg = (err && (err.message || err)) || (Array.isArray(data) && data[0] && data[0].error && data[0].error.message) || body || r.statusText;
          throw new Error('The AI provider said ' + r.status + ': ' + String(msg).trim());
        }
        return data || {};
      });
    }, function () { throw new Error('Could not reach the AI provider (network, or the server does not allow calls from a web page).'); });
  }

  function explain(s, e) {
    if (s.provider !== 'copilot') { return e; }
    if (/requested model is not supported|model_not_supported/i.test(e.message)) {
      return new Error('Copilot does not offer this model to a website. Try gpt-4.1 or gpt-4o.');
    }
    if (/ said 40[13]:/.test(e.message)) {
      return new Error(e.message + ' — check the token has the "Copilot Requests" permission and your account has Copilot.');
    }
    return e;
  }

  function listModels(s) {
    var url = baseOf(s) + '/models' + (s.provider === 'anthropic' ? '?limit=1000' : '');
    return request(url, { headers: headers(s) }).then(function (d) {
      var list = d.data || [];
      // Copilot models that name their endpoints refuse calls from a website
      if (s.provider === 'copilot') {
        list = list.filter(function (m) { return !(m.supported_endpoints || []).length && (!m.capabilities || m.capabilities.type === 'chat'); });
      }
      return list.map(function (m) { return String(m.id || '').replace(/^models\//, ''); }).filter(Boolean).sort();
    }, function (e) { throw explain(s, e); });
  }

  // ── one call ──
  function split(dataUrl) {
    var m = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/i.exec(dataUrl);
    return m ? { type: m[1], data: m[2] } : null;
  }
  function anthropicContent(content) {
    if (typeof content === 'string') { return content; }
    return content.map(function (p) {
      if (p.type === 'text') { return p; }
      var img = split(p.image_url.url);
      return { type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } };
    });
  }
  function textOf(content) {
    if (typeof content === 'string') { return content; }
    return (content || []).filter(function (p) { return p && p.type === 'text'; }).map(function (p) { return p.text; }).join('');
  }
  function call(s, messages, tokens) {
    if (s.provider === 'anthropic') {
      var system = messages.filter(function (m) { return m.role === 'system'; }).map(function (m) { return m.content; }).join('\n\n');
      var rest = messages.filter(function (m) { return m.role !== 'system'; }).map(function (m) { return { role: m.role, content: anthropicContent(m.content) }; });
      var send = function (max, retry) {
        return request(baseOf(s) + '/messages', { method: 'POST', headers: headers(s),
          body: JSON.stringify({ model: s.model, max_tokens: max, system: system, messages: rest }) }).then(function (d) {
          return textOf(d.content);
        }, function (e) {
          // a model with a lower output limit names it in the error
          var limit = retry && /max_tokens[^\d]*\d+\s*>\s*(\d+)/.exec(e.message);
          if (limit) { return send(Number(limit[1]), false); }
          throw e;
        });
      };
      return send(Math.max(tokens || 0, 8192), true);
    }
    return request(baseOf(s) + '/chat/completions', { method: 'POST', headers: headers(s), body: JSON.stringify({ model: s.model, messages: messages }) })
      .then(function (d) { return textOf(d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content); },
        function (e) { throw explain(s, e); });
  }

  function history(list) {
    var out = [];
    (list || []).forEach(function (m) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !m.content) { return; }
      var last = out[out.length - 1];
      if (last && last.role === m.role) { last.content += '\n\n' + m.content; } else { out.push({ role: m.role, content: m.content }); }
    });
    while (out.length && out[0].role !== 'user') { out.shift(); }
    while (out.length && out[out.length - 1].role !== 'assistant') { out.pop(); }
    return out;
  }

  function ready(s) { return !!s.model && (!!s.key || s.provider === 'custom'); }

  function run(payload) {
    var p = payload || {}, def = TASKS[p.task], s = load();
    if (!def) { return Promise.resolve({ error: 'This AI step is not available on the website.' }); }
    if (!ready(s)) { openDialog(SETUP); return Promise.resolve({ error: SETUP }); }
    var input = String(p.input == null ? '' : p.input);
    var user = p.question && String(p.question).trim() ? 'Request: ' + String(p.question).trim() + '\n\n' + input : input;
    var images = (p.images || []).filter(function (i) { return typeof i === 'string' && split(i); });
    var content = images.length ? [{ type: 'text', text: user }].concat(images.map(function (url) { return { type: 'image_url', image_url: { url: url } }; })) : user;
    var system = def.system;
    var W = window.SNEWritingStyle;
    if (W && W.forPayload) { var variant = W.forPayload(p.task, def, p); if (variant) { system = W.withStyle(system, null, variant); } }
    var messages = [{ role: 'system', content: system }].concat(history(p.history), [{ role: 'user', content: content }]);
    return call(s, messages, def.tokens).then(
      function (text) { return text ? { text: text } : { error: 'The AI sent an empty answer. Try again or pick another model.' }; },
      function (e) { return { error: e.message }; });
  }

  // ── settings dialog ──
  var dialog = null, note = null;
  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') { n.textContent = attrs[k]; } else if (k === 'class') { n.className = attrs[k]; } else { n.setAttribute(k, attrs[k]); }
    });
    (children || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }
  function field(label, control) { return el('label', { class: 'mp-ai-field' }, [el('span', { text: label }), control]); }
  function button(text, kind) { return el('button', { type: 'button', class: 'sne-btn sne-btn--sm sne-btn--' + kind, text: text }); }

  function build() {
    var provider = el('select', { class: 'sne-input' }, Object.keys(PROVIDERS).map(function (id) { return el('option', { value: id, text: PROVIDERS[id].label }); }));
    var base = el('input', { class: 'sne-input', type: 'url', placeholder: 'https://example.com/v1', spellcheck: 'false' });
    var key = el('input', { class: 'sne-input', type: 'password', autocomplete: 'off', spellcheck: 'false' });
    var model = el('input', { class: 'sne-input', type: 'text', list: 'mp-ai-models', placeholder: 'Model id, or press Load models', spellcheck: 'false' });
    var models = el('datalist', { id: 'mp-ai-models' });
    var remember = el('input', { type: 'checkbox' });
    var baseRow = field('Server address', base);
    var keyRow = field('API key', key);
    var hint = el('p', { class: 'mp-ai-hint' });
    var tokenLink = el('p', { class: 'mp-ai-hint' }, [el('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener noreferrer', text: 'Create a GitHub token ↗' })]);
    function show() {
      var copilot = provider.value === 'copilot';
      baseRow.hidden = provider.value !== 'custom';
      keyRow.firstChild.textContent = copilot ? 'GitHub token' : 'API key';
      hint.textContent = copilot ? COPILOT_HINT : HINT;
      tokenLink.hidden = !copilot;
    }
    note = el('p', { class: 'mp-ai-note', role: 'status' });
    var loadBtn = button('Load models', 'ghost'), testBtn = button('Test', 'ghost'), saveBtn = button('Save', 'primary');
    var forgetBtn = button('Forget key', 'ghost'), closeBtn = button('Close', 'ghost');

    function current() {
      return { provider: provider.value, baseUrl: base.value.trim(), key: key.value.trim(), model: model.value.trim(), remember: remember.checked };
    }
    function busy(promise, button) {
      button.disabled = true;
      promise.catch(function (e) { note.textContent = e.message; }).then(function () { button.disabled = false; });
    }
    provider.addEventListener('change', function () {
      show();
      models.textContent = '';
      model.value = provider.value === 'copilot' ? COPILOT_MODEL : '';
      key.value = '';
      note.textContent = '';
    });
    loadBtn.addEventListener('click', function () {
      note.textContent = 'Loading…';
      busy(new Promise(function (resolve) { resolve(listModels(current())); }).then(function (ids) {
        models.textContent = '';
        ids.forEach(function (id) { models.appendChild(el('option', { value: id })); });
        note.textContent = ids.length + ' models. Click the model box to pick one.';
      }), loadBtn);
    });
    testBtn.addEventListener('click', function () {
      var s = current();
      if (!ready(s)) { note.textContent = 'Enter the API key and a model first.'; return; }
      note.textContent = 'Testing…';
      busy(new Promise(function (resolve) { resolve(call(s, [{ role: 'user', content: 'Reply with the word OK.' }], 0)); }).then(function (t) {
        note.textContent = 'It answered: ' + t.trim();
      }), testBtn);
    });
    saveBtn.addEventListener('click', function () {
      var s = current();
      save(s);
      note.textContent = ready(s) ? 'Saved.' : 'Saved. AI also needs a key and a model.';
    });
    forgetBtn.addEventListener('click', function () { key.value = ''; save(current()); note.textContent = 'Key removed from this browser.'; });
    closeBtn.addEventListener('click', function () { dialog.close(); });

    dialog = el('dialog', { class: 'mp-ai', 'aria-label': 'AI settings' }, [
      el('h2', { text: '✨ AI settings' }),
      hint,
      field('Provider', provider), baseRow, keyRow, tokenLink, field('Model', model), models,
      el('label', { class: 'mp-ai-check' }, [remember, el('span', { text: 'Remember the key on this device. Leave off on a shared computer: without it the key is forgotten when the tab closes.' })]),
      note,
      el('div', { class: 'mp-ai-actions' }, [loadBtn, testBtn, forgetBtn, el('span', { class: 'mp-ai-space' }), closeBtn, saveBtn])
    ]);
    dialog.addEventListener('keydown', function (e) { e.stopPropagation(); });
    dialog.fill = function () {
      var s = load();
      provider.value = s.provider;
      base.value = s.baseUrl;
      key.value = s.key;
      model.value = s.model;
      remember.checked = s.remember;
      show();
    };
    document.body.appendChild(dialog);
  }

  function openDialog(message) {
    if (!dialog) { build(); }
    if (!dialog.open) { dialog.fill(); dialog.showModal(); }
    note.textContent = message || '';
  }

  var header = document.querySelector('.pal-top, .wb-top');
  if (header) {
    var open = el('button', { type: 'button', id: 'mp-ai-btn', class: 'sne-btn sne-btn--ghost sne-btn--sm', title: 'AI settings (GitHub Copilot or your own API key)', text: '🔑 AI key' });
    open.addEventListener('click', function () { openDialog(''); });
    header.insertBefore(open, document.getElementById('pal-help'));
  }

  // the site has no Presenter, video editor or mind map page: those hand-offs fail, so the board saves a file instead
  var H = window.SNEHandoff;
  if (H && H.openFiles) {
    var openFiles = H.openFiles;
    H.openFiles = function (page) {
      if (page !== 'whiteboard') { return Promise.reject(new Error('Not available on the website')); }
      return openFiles.apply(H, arguments);
    };
  }

  window.SNEWebAI = { run: run, tasks: TASKS, open: openDialog };
})();
