/**
 * The few extension APIs the pages use, on a plain web page: settings in localStorage, files of this site, and AI calls
 * answered by web/ai.js with the visitor's own API key. Everything else answers "not available". Loaded first.
 */
(function () {
  'use strict';
  var PREFIX = 'mp:';
  var base = new URL('../', document.currentScript.src);
  var listeners = [];
  var c = window.chrome || (window.chrome = {});

  function getURL(path) { return new URL(String(path || '').replace(/^\//, ''), base).href; }

  function read(key) {
    try { var v = localStorage.getItem(PREFIX + key); return v === null ? undefined : JSON.parse(v); } catch (e) { return undefined; }
  }
  function allKeys() {
    var out = [];
    try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k.indexOf(PREFIX) === 0) { out.push(k.slice(PREFIX.length)); } } } catch (e) { /* no storage */ }
    return out;
  }
  function done(cb, value) {
    var p = Promise.resolve(value);
    if (typeof cb === 'function') { p.then(cb); return undefined; }
    return p;
  }
  function changed(changes) { if (Object.keys(changes).length) { listeners.forEach(function (f) { f(changes, 'local'); }); } }

  var local = {
    get: function (keys, cb) {
      if (typeof keys === 'function') { cb = keys; keys = null; }
      var out = {};
      if (keys === null || keys === undefined) { allKeys().forEach(function (k) { out[k] = read(k); }); }
      else if (typeof keys === 'string' || Array.isArray(keys)) {
        [].concat(keys).forEach(function (k) { var v = read(k); if (v !== undefined) { out[k] = v; } });
      } else {
        Object.keys(keys).forEach(function (k) { var v = read(k); out[k] = v === undefined ? keys[k] : v; });
      }
      return done(cb, out);
    },
    set: function (values, cb) {
      var changes = {};
      Object.keys(values || {}).forEach(function (k) {
        var old = read(k);
        try { localStorage.setItem(PREFIX + k, JSON.stringify(values[k])); changes[k] = { oldValue: old, newValue: values[k] }; } catch (e) { /* storage full or blocked */ }
      });
      changed(changes);
      return done(cb);
    },
    remove: function (keys, cb) {
      var changes = {};
      [].concat(keys).forEach(function (k) {
        var old = read(k);
        try { localStorage.removeItem(PREFIX + k); } catch (e) { /* blocked */ }
        if (old !== undefined) { changes[k] = { oldValue: old }; }
      });
      changed(changes);
      return done(cb);
    }
  };

  // the bundled Comic Neue (used where Comic Sans MS isn't installed), in the shape shared/sne-fonts.js expects
  var fontPromise = null;
  function comicNeue() {
    fontPromise = fontPromise || fetch(getURL('fonts/google/pack.json')).then(function (r) { return r.json(); }).then(function (pack) {
      var entry = pack.fonts.filter(function (f) { return f.id === 'comic-neue'; })[0];
      return Promise.all(entry.faces.map(function (face) {
        return fetch(getURL('fonts/google/' + face.file)).then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
          var bytes = new Uint8Array(buf), bin = '';
          for (var i = 0; i < bytes.length; i++) { bin += String.fromCharCode(bytes[i]); }
          return { weight: face.weight, style: face.style, unicodeRange: face.unicodeRange, data: btoa(bin) };
        });
      })).then(function (faces) { return { font: { id: entry.id, family: entry.family, category: entry.category, faces: faces, at: 1 } }; });
    });
    return fontPromise;
  }

  function handle(message) {
    var type = message && message.type;
    if (type === 'SNE_AI_TASK' && window.SNEWebAI) {
      // unasked suggestions would spend the visitor's own API key, so they are never fetched
      if ((message.payload || {}).task === 'context-quick-actions') { return null; }
      return window.SNEWebAI.run(message.payload);
    }
    if (type === 'SNE_FONT_GET' && message.id === 'comic-neue') { return comicNeue(); }
    return null;
  }

  c.runtime = {
    getURL: getURL,
    lastError: undefined,
    sendMessage: function (message, options, cb) {
      var callback = typeof options === 'function' ? options : cb;
      var work = handle(message);
      var p = (work || Promise.reject(new Error('Not available on the website'))).then(
        function (res) { return { res: res }; }, function (e) { return { err: e }; });
      if (typeof callback !== 'function') { return p.then(function (o) { if (o.err) { throw o.err; } return o.res; }); }
      p.then(function (o) {
        if (o.err) { c.runtime.lastError = { message: o.err.message || String(o.err) }; }
        try { callback(o.res); } finally { c.runtime.lastError = undefined; }
      });
      return undefined;
    }
  };
  c.storage = {
    local: local,
    onChanged: { addListener: function (f) { listeners.push(f); }, removeListener: function (f) { var i = listeners.indexOf(f); if (i >= 0) { listeners.splice(i, 1); } } }
  };
})();
