/**
 * 🏛 Memory palace — storage (this browser only). Classic script (self.SNEPalaceStore) for the page and the service worker,
 * also module.exports for tests. Nothing leaves the browser.
 *
 * IndexedDB 'sne-memory-palace' (v1), three stores so that a library of picture-heavy palaces opens fast:
 *   'index'    {id, rev, title, method, topic, status active|retired, retiredAt, uses, zones, stations, items, filled, photos, withItems, seen, dues [ms], days,
 *               walks, lastWalk, sessions, lastSession, createdAt, updatedAt, savedAt, starred, deletedAt}   light, one per palace
 *   'palaces'  {id, palace}                                                                                  the whole palace (pictures included)
 *   'versions' {vid, palaceId, at, label, named, reason, title, stations, items, palace}                     snapshots (index palaceId)
 * Prefs live in localStorage 'sne-memory-palace-prefs'.
 *
 *   open(idb?) → store
 *     store.ready()                 probes the database; falls back to memory (kind 'memory', error set) when the browser refuses
 *     store.list()                  index records, newest saved first; the trash older than 30 days is emptied
 *     store.get(id)                 {…index, palace} | undefined
 *     store.save(palace, {rev, starred, force})  → {ok, rec} | {ok:false, conflict:true, current}; rev = the revision you last saw
 *     store.trash(id) / restore(id) / star(id, on) / remove(id)  (remove = forever, with every version)
 *     store.versions(id) / addVersion(id, palace, {label, named, reason}) / getVersion(vid) / removeVersion(vid)
 *     store.palaces()               every palace that is not in the trash (for a backup)
 *     store.onChange(fn)            other windows saving / trashing / removing (BroadcastChannel); returns the unsubscribe function
 *   meta(palace) / dueCount(rec, now) / newCount(rec) / nextDue(rec, now) / summary(recs, now) — pure helpers for the library
 *   autosave({delay, save, onResult, onError}) → {touch(palace), flush(), pending()}   one write per quiet pause
 *   versionDue(lastAt, now, everyMs)
 *   prefs.get() / prefs.set(patch)
 *
 * A save made against an older revision than the stored one is refused (conflict) so two windows never overwrite each other
 * silently; the page then offers: reload, keep mine, or save mine as a copy.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEPalaceStore = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  var DB = 'sne-memory-palace', VERSION = 1, PREFS = 'sne-memory-palace-prefs', CHANNEL = 'sne-memory-palace';
  var TRASH_DAYS = 30, KEEP_AUTO_VERSIONS = 15, VERSION_EVERY_MS = 600000;
  var KEYS = { index: 'id', palaces: 'id', versions: 'vid' };

  function core() {
    var g = typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : null);
    if (g && g.SNEPalace) { return g.SNEPalace; }
    if (typeof require === 'function') { try { return require('./memory-palace-core.js'); } catch (e) { return null; } }
    return null;
  }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

  // ── what the library needs to know about a palace without opening it ───────────────────────────────
  /** The light facts stored next to a palace: counts, when each reviewed station falls due, and the practice days. */
  function meta(p) {
    var P = core();
    if (!P) { throw new Error('memory-palace-core.js is not loaded'); }
    var st = P.stats(p);
    var dues = [], seen = 0, withItems = 0;
    P.route(p).forEach(function (r) {
      if (!r.station.items.length) { return; }
      withItems++;
      var s = r.station.srs || {};
      var d = s.due ? Date.parse(s.due) : NaN;
      if (s.reps > 0) { seen++; if (isFinite(d)) { dues.push(d); } }
    });
    dues.sort(function (a, b) { return a - b; });
    var stats = p.stats || {};
    return {
      title: p.title, method: p.method, topic: p.topic || '',
      status: p.status === 'retired' ? 'retired' : 'active', retiredAt: p.retiredAt || '', uses: (p.uses || []).length,
      zones: st.zones, stations: st.stations, items: st.items, filled: st.filled, photos: st.photos,
      withItems: withItems, seen: seen, dues: dues, days: clone(stats.days || {}),
      walks: stats.walks || 0, lastWalk: stats.lastWalk || '', sessions: stats.sessions || 0, lastSession: stats.lastSession || '',
      createdAt: p.createdAt || '', updatedAt: p.updatedAt || ''
    };
  }
  /** Stations due at `now` (reviewed stations whose due time has come). A retired palace asks for nothing. */
  function dueCount(rec, now) {
    if (rec && rec.status === 'retired') { return 0; }
    var n = 0, d = rec && rec.dues ? rec.dues : [];
    for (var i = 0; i < d.length; i++) { if (d[i] <= now) { n++; } }
    return n;
  }
  /** Stations with items that have never been reviewed. */
  function newCount(rec) {
    if (rec && rec.status === 'retired') { return 0; }
    return Math.max(0, ((rec && rec.withItems) || 0) - ((rec && rec.seen) || 0));
  }
  /** The next time something falls due (ms), 0 when nothing is scheduled. */
  function nextDue(rec, now) {
    if (rec && rec.status === 'retired') { return 0; }
    var d = rec && rec.dues ? rec.dues : [];
    for (var i = 0; i < d.length; i++) { if (d[i] > now) { return d[i]; } }
    return 0;
  }
  /** Totals over some index records: active palaces, stations, items, due now, new, the next due time and the practice days of all of them (retired ones are counted apart). */
  function summary(recs, now) {
    var out = { palaces: 0, retired: 0, stations: 0, items: 0, due: 0, fresh: 0, nextDue: 0, days: {}, lastPractice: '' };
    (recs || []).forEach(function (r) {
      if (r.deletedAt) { return; }
      var retired = r.status === 'retired';
      if (retired) { out.retired++; } else {
        out.palaces++;
        out.stations += r.stations || 0;
        out.items += r.items || 0;
        out.due += dueCount(r, now);
        out.fresh += newCount(r);
        var nd = nextDue(r, now);
        if (nd && (!out.nextDue || nd < out.nextDue)) { out.nextDue = nd; }
      }
      var days = r.days || {};
      Object.keys(days).forEach(function (k) {
        var d = out.days[k] || { n: 0, ok: 0 };
        d.n += (days[k] && days[k].n) || 0;
        d.ok += (days[k] && days[k].ok) || 0;
        out.days[k] = d;
      });
    });
    var keys = Object.keys(out.days).filter(function (k) { return out.days[k].n > 0; }).sort();
    out.lastPractice = keys.length ? keys[keys.length - 1] : '';
    return out;
  }

  // ── databases: memory (tests, private windows) and IndexedDB ──────────────────────────────────────
  function memoryDb() {
    var s = { index: {}, palaces: {}, versions: {} };
    return {
      kind: 'memory',
      all: function (store) { return Promise.resolve(Object.keys(s[store]).map(function (k) { return clone(s[store][k]); })); },
      get: function (store, key) { return Promise.resolve(clone(s[store][key])); },
      byField: function (store, field, value) {
        return Promise.resolve(Object.keys(s[store]).map(function (k) { return clone(s[store][k]); }).filter(function (r) { return r[field] === value; }));
      },
      write: function (ops) {
        ops.forEach(function (o) { if (o.op === 'put') { s[o.store][o.rec[KEYS[o.store]]] = clone(o.rec); } else { delete s[o.store][o.key]; } });
        return Promise.resolve();
      }
    };
  }

  function idbWrap(idb) {
    var dbp = null;
    function db() {
      if (dbp) { return dbp; }
      dbp = new Promise(function (resolve, reject) {
        var r = idb.open(DB, VERSION);
        r.onupgradeneeded = function () {
          var d = r.result;
          if (!d.objectStoreNames.contains('index')) { d.createObjectStore('index', { keyPath: 'id' }); }
          if (!d.objectStoreNames.contains('palaces')) { d.createObjectStore('palaces', { keyPath: 'id' }); }
          if (!d.objectStoreNames.contains('versions')) { d.createObjectStore('versions', { keyPath: 'vid' }).createIndex('palaceId', 'palaceId'); }
        };
        r.onsuccess = function () { resolve(r.result); };
        r.onerror = function () { dbp = null; reject(r.error || new Error('The browser refused to open the palace database.')); };
        r.onblocked = function () { dbp = null; reject(new Error('The palace database is blocked by another window.')); };
      });
      return dbp;
    }
    function run(stores, mode, fn) {
      return db().then(function (d) {
        return new Promise(function (resolve, reject) {
          var t = d.transaction(stores, mode), map = {}, out;
          stores.forEach(function (n) { map[n] = t.objectStore(n); });
          var req = fn(map);
          if (req) { req.onsuccess = function () { out = req.result; }; }
          t.oncomplete = function () { resolve(out); };
          t.onerror = function () { reject(t.error || new Error('Storage failed.')); };
          t.onabort = function () { reject(t.error || new Error('Storage was cancelled.')); };
        });
      });
    }
    return {
      kind: 'idb',
      all: function (store) { return run([store], 'readonly', function (m) { return m[store].getAll(); }); },
      get: function (store, key) { return run([store], 'readonly', function (m) { return m[store].get(key); }); },
      byField: function (store, field, value) { return run([store], 'readonly', function (m) { return m[store].index(field).getAll(value); }); },
      write: function (ops) {
        var stores = [];
        ops.forEach(function (o) { if (stores.indexOf(o.store) < 0) { stores.push(o.store); } });
        if (!stores.length) { return Promise.resolve(); }
        return run(stores, 'readwrite', function (m) {
          ops.forEach(function (o) { if (o.op === 'put') { m[o.store].put(o.rec); } else { m[o.store].delete(o.key); } });
        });
      }
    };
  }

  function makeChannel() {
    try { return root && root.BroadcastChannel ? new root.BroadcastChannel(CHANNEL) : null; } catch (e) { return null; }
  }

  // ── the store ────────────────────────────────────────────────────────────────────────────────────
  function open(idb) {
    var raw, fallbackError = '';
    var i = idb === undefined ? (root && root.indexedDB) : idb;
    try { raw = i ? idbWrap(i) : memoryDb(); } catch (e) { raw = memoryDb(); fallbackError = String((e && e.message) || e); }
    var now = function () { return Date.now(); };
    var chan = null, listeners = [], me = Math.random().toString(36).slice(2);

    function ensureChan() {
      if (chan) { return chan; }
      chan = makeChannel();
      if (chan) {
        chan.onmessage = function (e) {
          var m = e && e.data;
          if (!m || m.from === me) { return; }
          listeners.slice().forEach(function (f) { try { f(m); } catch (err) { /* a listener must not stop the others */ } });
        };
      }
      return chan;
    }
    function notify(msg) {
      var c = ensureChan();
      if (c) { try { c.postMessage(Object.assign({ from: me, at: now() }, msg)); } catch (e) { /* closed */ } }
    }
    function newVid() { return 'v' + now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); }

    var api = {
      get kind() { return raw.kind; },
      get error() { return fallbackError; },
      /** Opens the database once; when the browser refuses, the store keeps working in memory (and says so in `kind` / `error`). */
      ready: function () {
        return raw.all('index').then(function () { return api; }, function (e) {
          fallbackError = String((e && e.message) || e || 'storage unavailable');
          raw = memoryDb();
          return api;
        });
      },
      list: function () {
        return raw.all('index').then(function (list) {
          var cut = now() - TRASH_DAYS * 864e5, keep = [], purge = [];
          (list || []).forEach(function (r) { if (r.deletedAt && r.deletedAt < cut) { purge.push(r.id); } else { keep.push(r); } });
          return Promise.all(purge.map(function (id) { return api.remove(id); })).then(function () {
            return keep.sort(function (a, b) { return (b.savedAt || 0) - (a.savedAt || 0); });
          });
        });
      },
      get: function (id) {
        return Promise.all([raw.get('index', id), raw.get('palaces', id)]).then(function (r) {
          if (!r[0] || !r[1]) { return undefined; }
          return Object.assign({}, r[0], { palace: r[1].palace });
        });
      },
      /** Saves the palace and its light index in one transaction. Pass the `rev` you last saw to detect another window's save. */
      save: function (palace, o) {
        o = o || {};
        if (!palace || typeof palace.id !== 'string' || !palace.id) { return Promise.reject(new Error('A palace needs an id to be saved.')); }
        return raw.get('index', palace.id).then(function (old) {
          if (old && o.rev != null && old.rev !== o.rev && !o.force) { return { ok: false, conflict: true, current: old }; }
          var rev = (old ? old.rev || 0 : 0) + 1;
          var rec = Object.assign(meta(palace), {
            id: palace.id, rev: rev, savedAt: now(),
            starred: o.starred != null ? !!o.starred : !!(old && old.starred),
            deletedAt: o.deletedAt != null ? o.deletedAt : ((old && old.deletedAt) || 0)
          });
          return raw.write([{ store: 'index', op: 'put', rec: rec }, { store: 'palaces', op: 'put', rec: { id: palace.id, palace: palace } }]).then(function () {
            notify({ type: 'saved', id: palace.id, rev: rev });
            return { ok: true, rec: rec };
          });
        });
      },
      trash: function (id) { return setFlag(id, function (r) { r.deletedAt = now(); }, 'trashed'); },
      restore: function (id) { return setFlag(id, function (r) { r.deletedAt = 0; }, 'restored'); },
      star: function (id, on) { return setFlag(id, function (r) { r.starred = !!on; }, 'starred'); },
      /** Deletes the palace for good, with every version. */
      remove: function (id) {
        return api.versions(id).then(function (vs) {
          var ops = vs.map(function (v) { return { store: 'versions', op: 'delete', key: v.vid }; });
          ops.push({ store: 'index', op: 'delete', key: id }, { store: 'palaces', op: 'delete', key: id });
          return raw.write(ops);
        }).then(function () { notify({ type: 'removed', id: id }); });
      },
      /** Every palace that is not in the trash, whole (for a backup). */
      palaces: function () {
        return api.list().then(function (list) {
          var live = list.filter(function (r) { return !r.deletedAt; });
          return Promise.all(live.map(function (r) { return api.get(r.id); })).then(function (all) {
            return all.filter(Boolean).map(function (r) { return r.palace; });
          });
        });
      },
      /** Snapshots of one palace, newest first, without the palaces themselves. */
      versions: function (palaceId) {
        return raw.byField('versions', 'palaceId', palaceId).then(function (list) {
          return (list || []).sort(function (a, b) { return b.at - a.at; }).map(function (v) {
            var c = Object.assign({}, v); delete c.palace; return c;
          });
        });
      },
      /** A full copy. Automatic snapshots beyond the newest 15 are dropped; named (★) ones are kept. */
      addVersion: function (palaceId, palace, o) {
        o = o || {};
        var P = core(), st = P ? P.stats(palace) : { stations: 0, items: 0 };
        var v = { vid: newVid(), palaceId: palaceId, at: now(), label: o.label || '', named: !!o.named, reason: o.reason || '', title: palace.title, stations: st.stations, items: st.items, palace: palace };
        return raw.write([{ store: 'versions', op: 'put', rec: v }]).then(function () {
          return api.versions(palaceId);
        }).then(function (vs) {
          var autos = vs.filter(function (x) { return !x.named; });
          var ops = autos.slice(KEEP_AUTO_VERSIONS).map(function (x) { return { store: 'versions', op: 'delete', key: x.vid }; });
          return ops.length ? raw.write(ops) : null;
        }).then(function () { var c = Object.assign({}, v); delete c.palace; return c; });
      },
      getVersion: function (vid) { return raw.get('versions', vid); },
      removeVersion: function (vid) { return raw.write([{ store: 'versions', op: 'delete', key: vid }]); },
      onChange: function (fn) {
        listeners.push(fn);
        ensureChan();
        return function () { listeners = listeners.filter(function (f) { return f !== fn; }); };
      },
      setNow: function (fn) { now = fn; }
    };

    function setFlag(id, mutate, type) {
      return raw.get('index', id).then(function (r) {
        if (!r) { return null; }
        mutate(r);
        return raw.write([{ store: 'index', op: 'put', rec: r }]).then(function () { notify({ type: type, id: id }); return r; });
      });
    }
    return api;
  }

  /** Debounced saving: touch(palace) after every change, one save per quiet pause of `delay` ms; flush() saves now. */
  function autosave(o) {
    o = o || {};
    var delay = o.delay === undefined ? 800 : o.delay;
    var T = o.timers || { set: function (f, ms) { return setTimeout(f, ms); }, clear: function (h) { clearTimeout(h); } };
    var timer = null, latest = null, saving = null;
    function run() {
      timer = null;
      if (!latest) { return saving || Promise.resolve(); }
      var p = latest; latest = null;
      var prior = saving || Promise.resolve();
      saving = prior.then(function () { return o.save(p); }).then(function (res) { if (o.onResult) { o.onResult(res); } }, function (e) { if (o.onError) { o.onError(e); } }).then(function () { saving = null; });
      return saving;
    }
    return {
      touch: function (p) { latest = p; if (timer) { T.clear(timer); } timer = T.set(run, delay); },
      flush: function () { if (timer) { T.clear(timer); timer = null; } return run(); },
      pending: function () { return !!latest; }
    };
  }

  function versionDue(lastAt, now, everyMs) { return !lastAt || (now - lastAt) >= (everyMs || VERSION_EVERY_MS); }

  var prefs = {
    get: function () { try { return JSON.parse(root.localStorage.getItem(PREFS) || '{}') || {}; } catch (e) { return {}; } },
    set: function (patch) {
      var p = Object.assign(prefs.get(), patch || {});
      try { root.localStorage.setItem(PREFS, JSON.stringify(p)); } catch (e) { /* no storage: the preference is only kept for this page */ }
      return p;
    }
  };

  return {
    open: open, autosave: autosave, versionDue: versionDue, prefs: prefs, memoryDb: memoryDb,
    meta: meta, dueCount: dueCount, newCount: newCount, nextDue: nextDue, summary: summary,
    DB: DB, TRASH_DAYS: TRASH_DAYS, KEEP_AUTO_VERSIONS: KEEP_AUTO_VERSIONS, VERSION_EVERY_MS: VERSION_EVERY_MS
  };
}));
