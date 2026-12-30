/**
 * SNETabProxy — instance access for extension pages (app-scaffolder, integration-builder, query-translator) through
 * a ServiceNow tab: GET_TOKEN + SN_API_REQUEST on frame 0 (content.js), so every call uses that tab's own session.
 * Nothing else is called.
 *
 *   listTabs(preferId) → Promise<[tab]>        (instance tabs, newest first; preferId kept even on a custom domain)
 *   connect(tab) → conn: { origin, get(path, query), post(table, body), lookup(table, query), currentApp(), currentUpdateSet(),
 *                          fields(table), count(table, query), runSteps(steps, { onStep, stopped, verifyRefs }) → Promise<{ created, errors, repaired, unlinked, stoppedAt }> }
 *   After each create, parent links the Table API may drop (VERIFY_REFS) are read back and PATCHed when empty;
 *   still-empty ones come back in `unlinked` (reported by SNEStudioShell.resultView).
 *   fillTabSelect(select, tabs, preferId)
 */
(function (root) {
  'use strict';

  var SN_URL = /^https:\/\/[^/]+\.(service-now|servicenow)\.com\//i;

  function originOf(u) { try { return new URL(u).origin; } catch (e) { return ''; } }

  /** Other https origins of open tabs that are ServiceNow instances on a custom domain (the SW's session-cookie /
   *  instance-list check, SNE_IS_SN_ORIGIN). Resolves {origin: true|false}; {} when the SW can't be asked. */
  function customOrigins(tabs) {
    var seen = {};
    tabs.forEach(function (t) {
      var u = t.url || '';
      if (/^https:\/\//.test(u) && !SN_URL.test(u)) { var o = originOf(u); if (o) { seen[o] = 1; } }
    });
    var origins = Object.keys(seen);
    if (!origins.length || !chrome.runtime || !chrome.runtime.sendMessage) { return Promise.resolve({}); }
    return new Promise(function (resolve) {
      var done = false, timer = setTimeout(function () { if (!done) { done = true; resolve({}); } }, 3000);
      try {
        chrome.runtime.sendMessage({ type: 'SNE_IS_SN_ORIGIN', origins: origins }, function (r) {
          void chrome.runtime.lastError;
          if (done) { return; }
          done = true; clearTimeout(timer);
          resolve((r && r.result) || {});
        });
      } catch (e) { done = true; clearTimeout(timer); resolve({}); }
    });
  }

  function listTabs(preferId) {
    return new Promise(function (resolve) {
      chrome.tabs.query({}, function (tabs) {
        tabs = tabs || [];
        customOrigins(tabs).then(function (custom) {
          var list = tabs.filter(function (t) { return SN_URL.test(t.url || '') || (/^https:\/\//.test(t.url || '') && custom[originOf(t.url)] === true); });
          if (preferId != null && !list.some(function (t) { return t.id === preferId; })) {
            var given = tabs.filter(function (t) { return t.id === preferId && /^https:\/\//.test(t.url || ''); })[0];
            if (given) { list.unshift(given); }
          }
          list.sort(function (a, b) { return (a.id === preferId ? -1 : 0) - (b.id === preferId ? -1 : 0) || (b.lastAccessed || 0) - (a.lastAccessed || 0); });
          resolve(list);
        });
      });
    });
  }

  function hostOf(u) { try { return new URL(u).host; } catch (e) { return String(u || ''); } }

  function fillTabSelect(sel, tabs, preferId) {
    sel.textContent = '';
    tabs.forEach(function (t) {
      var o = document.createElement('option');
      o.value = String(t.id);
      o.textContent = hostOf(t.url) + ' — ' + String(t.title || '');
      sel.appendChild(o);
    });
    if (!tabs.length) { var o = document.createElement('option'); o.value = ''; o.textContent = 'No ServiceNow tab open'; sel.appendChild(o); }
    if (preferId != null && tabs.some(function (t) { return t.id === preferId; })) { sel.value = String(preferId); }
  }

  function tabMsg(tabId, msg, frameId, ms) {
    // REST calls go through the service worker first (the tab may be frozen); the tab is the fallback
    if (msg && msg.type === 'SN_API_REQUEST' && msg.params && !msg.__viaTab) {
      var p = msg.params, q = qs(p.query).replace(/^\?/, ''), path = String(p.path || '') + (q ? (String(p.path || '').indexOf('?') >= 0 ? '&' : '?') + q : '');
      return workerReq(tabId, p.method || 'GET', path, p.body).then(function (data) {
        if (data !== null) { return data; }
        return tabMsg(tabId, Object.assign({}, msg, { __viaTab: true }), frameId, ms);
      });
    }
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(new Error('The ServiceNow tab did not answer (reload it).')); } }, ms || 30000);
      chrome.tabs.sendMessage(tabId, msg, frameId != null ? { frameId: frameId } : {}, function (r) {
        if (done) { return; }
        done = true; clearTimeout(timer);
        if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message + ' — open or reload the ServiceNow tab.')); return; }
        if (r && r.error) { reject(new Error(r.error)); return; }
        resolve(r);
      });
    });
  }

  function qs(query) {
    if (!query) { return ''; }
    var parts = [];
    Object.keys(query).forEach(function (k) { if (query[k] !== undefined && query[k] !== null && query[k] !== '') { parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(query[k])); } });
    return parts.length ? '?' + parts.join('&') : '';
  }

  /**
   * Parent links the Table API is known (or suspected) to drop on create. sys_ui_policy_action.ui_policy is documented
   * by serac-labs/serac (Apache-2.0, shared/scripted-exec.ts; idea only); the others are the same kind of parent link
   * our creators set, checked the same way (one GET per created record; a PATCH only when the field came back wrong).
   */
  var VERIFY_REFS = {
    sys_ui_policy_action: ['ui_policy'],
    catalog_ui_policy_action: ['ui_policy'],
    sys_ui_form_section: ['sys_ui_form', 'sys_ui_section'],
    sys_ui_element: ['sys_ui_section'],
    sys_security_acl_role: ['sys_security_acl', 'sys_user_role'],
    sys_rest_message_fn: ['rest_message'],
    sys_rest_message_fn_parameters: ['rest_message_function'],
    sys_rest_message_headers: ['rest_message'],
    sys_rest_message_fn_headers: ['rest_message_function'],
    sys_ws_operation: ['web_service_definition'],
    sys_transform_entry: ['map']
  };

  /**
   * Which ref fields of a step to read back. verifyRefs: undefined / true = VERIFY_REFS (+ step.verifyRefs);
   * 'all' = every ref; false = none; {table: [fields]} = added to VERIFY_REFS. Only fields the step actually set.
   */
  function refsToVerify(step, names, verifyRefs) {
    names = names || Object.keys((step && step.refs) || {});
    if (verifyRefs === false) { return []; }
    if (verifyRefs === 'all') { return names.slice(); }
    var want = {};
    (VERIFY_REFS[step.table] || []).forEach(function (f) { want[f] = 1; });
    if (verifyRefs && typeof verifyRefs === 'object') { (verifyRefs[step.table] || []).forEach(function (f) { want[f] = 1; }); }
    (Array.isArray(step.verifyRefs) ? step.verifyRefs : []).forEach(function (f) { want[f] = 1; });
    return names.filter(function (f) { return want[f]; });
  }

  function refValue(v) {
    if (v && typeof v === 'object') { return String(v.value || ''); }
    return v == null ? '' : String(v);
  }

  /**
   * After a create: every field in `fields` must hold body[field]. Reads the record back (unless the POST answer
   * already shows the value), PATCHes the wrong ones (part of the confirmed create of this record) and reads again.
   * → Promise<{repaired: [{key, table, sys_id, label, field, expected}], unlinked: [{…, error?}]}> (never rejects)
   */
  function verifyCreatedRefs(conn, step, rec, body, fields) {
    var out = { repaired: [], unlinked: [] };
    var todo = (fields || []).filter(function (f) { return body[f] && refValue(rec[f]) !== String(body[f]); });
    if (!todo.length) { return Promise.resolve(out); }
    var id = rec.sys_id, base = { key: step.key, table: step.table, sys_id: id, label: step.label };
    function entry(f, extra) { var x = { field: f, expected: String(body[f]) }; Object.keys(base).forEach(function (k) { x[k] = base[k]; }); if (extra) { x.error = extra; } return x; }
    function read() { return conn.rows(step.table, 'sys_id=' + id, todo.join(','), 1).then(function (rows) { return (rows && rows[0]) || {}; }); }
    function wrong(row) { return todo.filter(function (f) { return refValue(row[f]) !== String(body[f]); }); }
    return read().then(function (row) {
      var bad = wrong(row);
      if (!bad.length) { return out; }
      if (typeof conn.patch !== 'function') { bad.forEach(function (f) { out.unlinked.push(entry(f, 'this connection cannot update records')); }); return out; }
      var patch = {};
      bad.forEach(function (f) { patch[f] = String(body[f]); });
      return conn.patch(step.table, id, patch).then(read).then(function (row2) {
        var still = wrong(row2);
        bad.forEach(function (f) { (still.indexOf(f) >= 0 ? out.unlinked : out.repaired).push(entry(f)); });
        return out;
      });
    }).catch(function (e) {
      todo.forEach(function (f) { if (!out.repaired.some(function (x) { return x.field === f; })) { out.unlinked.push(entry(f, String(e && e.message || e))); } });
      return out;
    });
  }

  /**
   * One /api/now/ call through the service worker with the user's session (background/instance-api-bg.js SNE_SN_API).
   * Not through the tab: the browser freezes background tabs and a frozen tab answers no messages, so a tool page
   * next to it could wait for minutes. → Promise<data> | rejects {message, status}; resolves null when the worker
   * route is not available (old worker, content-script context) so the caller can fall back to the tab.
   */
  function workerReq(tabId, method, path, body) {
    if (!(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage && chrome.tabs)) { return Promise.resolve(null); }
    return new Promise(function (resolve, reject) {
      try {
        chrome.runtime.sendMessage({ type: 'SNE_SN_API', tabId: tabId, method: method, path: path, body: body == null ? null : body }, function (r) {
          var e = chrome.runtime.lastError;
          if (e || !r) { resolve(null); return; }
          if (r.error) { var err = new Error(r.error); err.status = r.status; reject(err); return; }
          resolve(r.data);
        });
      } catch (e) { resolve(null); }
    });
  }

  function connect(tab) {
    var origin = new URL(tab.url).origin, tokenP = null, viaTab = false;
    function token() { if (!tokenP) { tokenP = tabMsg(tab.id, { type: 'GET_TOKEN' }, null, 8000).catch(function () { return ''; }); } return tokenP; }
    function tabReq(method, path, body) {
      return token().then(function (tok) {
        return tabMsg(tab.id, { type: 'SN_API_REQUEST', __viaTab: true, params: { method: method, baseUrl: origin, token: tok, path: path, body: body } }, 0, 120000);
      });
    }
    function req(method, path, body) {
      if (viaTab) { return tabReq(method, path, body); }
      return workerReq(tab.id, method, path, body).then(function (data) {
        if (data !== null) { return data; }
        viaTab = true;                                  // no worker route: the tab, as before
        return tabReq(method, path, body);
      });
    }
    var conn = {
      origin: origin, tab: tab,
      get: function (path, query) { return req('GET', path.replace(/^\/?api\/now\//, '') + qs(query)); },
      post: function (table, body) { return req('POST', 'table/' + table + '?sysparm_input_display_value=false&sysparm_exclude_reference_link=true', body).then(function (r) { return r && r.result; }); },
      patch: function (table, sysId, body) { return req('PATCH', 'table/' + table + '/' + sysId + '?sysparm_exclude_reference_link=true', body).then(function (r) { return r && r.result; }); },
      // PUT for the ui/concoursepicker switches (current application / update set), e.g. put('ui/concoursepicker/application', {app_id})
      put: function (path, body) { return req('PUT', path.replace(/^\/?api\/now\//, ''), body); },
      rows: function (table, query, fields, limit) {
        return conn.get('table/' + table, { sysparm_query: query, sysparm_fields: fields, sysparm_limit: limit || 100, sysparm_exclude_reference_link: 'true' })
          .then(function (r) { return (r && r.result) || []; });
      },
      lookup: function (table, query) {
        return conn.rows(table, query, 'sys_id', 1).then(function (rows) { return rows[0] ? rows[0].sys_id : ''; });
      },
      currentApp: function () {
        return conn.get('ui/concoursepicker/application').then(function (r) {
          var c = r && r.result && r.result.current;
          return c ? { sysId: c.sysId || c.sys_id || '', name: c.name || c.displayName || '', scope: c.scope || '' } : null;
        }).catch(function () { return null; }).then(function (app) {
          if (!app || app.scope || !app.sysId) { return app; }
          if (app.sysId === 'global') { app.scope = 'global'; return app; }
          return conn.rows('sys_scope', 'sys_id=' + app.sysId, 'scope,name', 1).then(function (rows) { if (rows[0]) { app.scope = rows[0].scope; app.name = app.name || rows[0].name; } return app; });
        });
      },
      currentUpdateSet: function () {
        return conn.get('ui/concoursepicker/updateset').then(function (r) {
          var c = r && r.result && r.result.current;
          return c ? { sysId: c.sysId || c.sys_id || '', name: c.name || c.displayName || '' } : null;
        }).catch(function () { return null; });
      },
      /** Fields of a table and its parents: [{ name, label, type, reference }] */
      fields: function (table) {
        var chain = [table];
        function parents(t, n) {
          if (n > 6) { return Promise.resolve(); }
          return conn.get('table/sys_db_object', { sysparm_query: 'name=' + t, sysparm_fields: 'super_class.name', sysparm_limit: 1 }).then(function (r) {
            var p = r && r.result && r.result[0] && r.result[0]['super_class.name'];
            if (p) { chain.push(p); return parents(p, n + 1); }
          }).catch(function () { /* stop */ });
        }
        return parents(table, 0).then(function () {
          return conn.rows('sys_dictionary', 'nameIN' + chain.join(',') + '^elementISNOTEMPTY', 'element,column_label,internal_type,reference,name', 2000);
        }).then(function (rows) {
          var seen = {}, out = [];
          rows.forEach(function (r) {
            if (seen[r.element]) { return; }
            seen[r.element] = true;
            out.push({ name: r.element, label: r.column_label, type: r.internal_type, reference: r.reference || '', table: r.name });
          });
          return out;
        });
      },
      count: function (table, query) {
        return conn.get('stats/' + table, { sysparm_count: 'true', sysparm_query: query }).then(function (r) {
          var s = r && r.result && r.result.stats;
          return s ? Number(s.count) : NaN;
        });
      },
      /**
       * Create records from ordered steps (SNEDevTools.creationSteps / restCreationSteps). Refs resolve to earlier keys
       * or lookups; existing records with the same identity are reported, never changed. Stops at the first error.
       */
      runSteps: function (steps, opts) {
        opts = opts || {};
        var DT = root.SNEDevTools, created = [], keys = {}, errors = [], repaired = [], unlinked = [], i = 0;
        function resolveRef(v) {
          var tries = DT.parseRef(v), k = 0;
          function next() {
            if (k >= tries.length) { return Promise.resolve(''); }
            var t = tries[k++];
            if (t.key) { return keys[t.key] ? Promise.resolve(keys[t.key]) : next(); }
            return conn.lookup(t.table, t.query).then(function (id) { return id || next(); });
          }
          return next();
        }
        function step() {
          if (i >= steps.length) { return Promise.resolve(); }
          if (opts.stopped && opts.stopped()) { return Promise.resolve({ stoppedAt: i }); }
          var s = steps[i], body = JSON.parse(JSON.stringify(s.payload || {})), names = Object.keys(s.refs || {});
          if (opts.onStep) { opts.onStep(i, s, 'running'); }
          return names.reduce(function (p, f) {
            return p.then(function () { return resolveRef(s.refs[f]).then(function (id) {
              if (!id) { throw new Error(s.label + ': could not find ' + f + ' (' + s.refs[f].replace(/^lookup:/, '') + ').'); }
              body[f] = id;
            }); });
          }, Promise.resolve()).then(function () { return conn.post(s.table, body); }).then(function (rec) {
            if (!rec || !rec.sys_id) { throw new Error(s.label + ': the instance did not return the new record.'); }
            keys[s.key] = rec.sys_id;
            created.push({ key: s.key, table: s.table, sys_id: rec.sys_id, label: s.label });
            // the Table API drops some parent links on create (sys_ui_policy_action.ui_policy) → read back, PATCH, report
            return verifyCreatedRefs(conn, s, rec, body, refsToVerify(s, names, opts.verifyRefs)).then(function (out) {
              out.repaired.forEach(function (x) { repaired.push(x); });
              out.unlinked.forEach(function (x) { unlinked.push(x); });
              if (opts.onStep) { opts.onStep(i, s, 'done', rec.sys_id); }
              i++;
              return step();
            });
          });
        }
        return step().then(function (r) { return { created: created, errors: errors, repaired: repaired, unlinked: unlinked, stoppedAt: r && r.stoppedAt != null ? r.stoppedAt : null }; }, function (e) {
          errors.push(String(e && e.message || e));
          if (opts.onStep) { opts.onStep(i, steps[i], 'error', null, String(e && e.message || e)); }
          return { created: created, errors: errors, repaired: repaired, unlinked: unlinked, stoppedAt: i };
        });
      }
    };
    return conn;
  }

  /** Ask the tab to open the Background Script popup with a script in it (nothing runs until the user clicks Run). */
  function openInBgScript(tab, script) {
    return new Promise(function (resolve) {
      // _push reaches a popup that is already open (it only reads _last when it opens)
      chrome.storage.local.set({ sne_bgscript_last: String(script || ''), sne_bgscript_push: { script: String(script || ''), at: Date.now() } }, function () {
        chrome.runtime.sendMessage({ type: 'INJECT_INTO_TAB', tabId: tab.id }, function () {
          void chrome.runtime.lastError;
          setTimeout(function () {
            chrome.tabs.sendMessage(tab.id, { type: 'OPEN_BGSCRIPT_POPUP' }, { frameId: 0 }, function (r) {
              void chrome.runtime.lastError;
              chrome.tabs.update(tab.id, { active: true }, function () { void chrome.runtime.lastError; });
              resolve(!!(r && r.success !== false));
            });
          }, 300);
        });
      });
    });
  }

  function param(name) { try { return new URLSearchParams(location.search).get(name); } catch (e) { return null; } }

  root.SNETabProxy = { VERIFY_REFS: VERIFY_REFS, refsToVerify: refsToVerify, verifyCreatedRefs: verifyCreatedRefs, listTabs: listTabs, fillTabSelect: fillTabSelect, connect: connect, tabMsg: tabMsg, openInBgScript: openInBgScript, hostOf: hostOf, param: param };
})(typeof self !== 'undefined' ? self : this);
