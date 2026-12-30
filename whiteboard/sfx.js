/*
 * ✏️ Whiteboard animation — own sound effects, synthesised (no audio files, nothing downloaded). Classic script
 * (self.SNEWhiteboardSfx) + module.exports.
 *
 * Every sound is computed sample by sample from seeded noise / sines (deterministic: the same track gives the same
 * samples): marker squeak + scratch (band-passed noise, its loudness following the pen speed of each stroke), chalk
 * scratch (grainy high noise), pen (thin, quiet), tap (the pen touching the board), pop, whoosh (a sweeping band of
 * noise), ding (a small bell), erase (a rubbing low noise). mix() lays a track (SNEWhiteboardMotion.sfxTrack) on one
 * mono Float32Array; render() turns it into an AudioBuffer through an OfflineAudioContext.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardSfx = api; }
}(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  var TYPES = ['marker', 'chalk', 'pen', 'tap', 'pop', 'whoosh', 'ding', 'erase'];

  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hashStr(s) {
    var h = 2166136261;
    s = String(s);
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  /** RBJ band-pass biquad (constant 0 dB peak); f / q may change per sample through setF */
  function bandpass(sr) {
    var b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    function setF(f, q) {
      f = Math.max(20, Math.min(sr * 0.45, f));
      var w = 2 * Math.PI * f / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al;
      b0 = al / a0; b1 = 0; b2 = -al / a0; a1 = -2 * Math.cos(w) / a0; a2 = (1 - al) / a0;
    }
    return { setF: setF, run: function (x) { var y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; } };
  }
  /** loudness 0..1 of a scratch at t (ms from its start): strokes = [[s, e]]; the speed rises and falls inside a stroke */
  function strokeEnv(t, strokes, seed) {
    for (var i = 0; i < strokes.length; i++) {
      var s = strokes[i][0], e = strokes[i][1];
      if (t >= s && t < e) {
        var d = Math.max(1, e - s), a = Math.min(1, (t - s) / Math.min(18, d / 3)), r = Math.min(1, (e - t) / Math.min(30, d / 3));
        var speed = 0.62 + 0.38 * Math.sin(Math.PI * (t - s) / d) + 0.12 * Math.sin((t - s) * 0.031 + seed % 7);
        return Math.max(0, a * r * speed);
      }
    }
    return 0;
  }
  /**
   * one sound as samples: {type, durationMs, gain, strokes?, seed?} → Float32Array (dings get a tail past durationMs)
   */
  function synth(item, sr) {
    sr = sr || 44100;
    var type = item.type, gain = item.gain == null ? 0.5 : item.gain, dur = Math.max(1, item.durationMs || 100);
    var tail = type === 'ding' ? 0 : type === 'pop' ? 40 : 30;
    var n = Math.max(1, Math.round((dur + tail) / 1000 * sr)), out = new Float32Array(n);
    var r = rng(item.seed || hashStr(type + ':' + item.startMs + ':' + dur)), seed = item.seed || 1, i, t;
    var strokes = item.strokes && item.strokes.length ? item.strokes : [[0, dur]];
    if (type === 'marker' || type === 'chalk' || type === 'pen' || type === 'erase') {
      var bp = bandpass(sr), bp2 = bandpass(sr);
      var f0 = type === 'marker' ? 2600 : type === 'chalk' ? 4300 : type === 'pen' ? 6200 : 900;
      var qf = type === 'marker' ? 1.1 : type === 'chalk' ? 0.8 : type === 'pen' ? 1.6 : 0.6;
      var lvl = type === 'pen' ? 0.45 : type === 'erase' ? 0.8 : 1;
      bp.setF(f0, qf); bp2.setF(f0 * 1.6, 2.2);
      var squeakPh = 0, grain = 0;
      for (i = 0; i < n; i++) {
        t = i / sr * 1000;
        var env = type === 'erase' ? (t < dur ? Math.min(1, t / 40) * Math.min(1, (dur - t) / 60) * (0.55 + 0.45 * Math.abs(Math.sin(t * 0.019))) : 0) : strokeEnv(t, strokes, seed);
        if (env <= 0 && i % 64) { out[i] = 0; bp.run(0); bp2.run(0); continue; }
        if (i % 64 === 0) { bp.setF(f0 * (0.85 + 0.3 * env), qf); }
        var w = r() * 2 - 1, v = bp.run(w) * 1.6 + bp2.run(w) * 0.5;
        if (type === 'chalk') {
          // grains: short bursts that make chalk sound rough
          if (r() < 0.004) { grain = 1; }
          grain *= 0.993; v *= 0.55 + grain * 1.4;
        }
        if (type === 'marker') {
          // the squeak: a faint tone that follows the speed
          squeakPh += 2 * Math.PI * (1750 + 260 * env) / sr;
          v += Math.sin(squeakPh) * 0.16 * env * env;
        }
        out[i] = v * env * lvl * gain;
      }
    } else if (type === 'tap') {
      var bpT = bandpass(sr); bpT.setF(2400, 0.9);
      for (i = 0; i < n; i++) {
        t = i / sr;
        out[i] = (bpT.run(r() * 2 - 1) * Math.exp(-t * 260) * 1.6 + Math.sin(2 * Math.PI * 165 * t) * Math.exp(-t * 70) * 0.5) * gain;
      }
    } else if (type === 'pop') {
      var ph = 0;
      for (i = 0; i < n; i++) {
        t = i / sr;
        var f = 180 + 760 * Math.exp(-t * 28);
        ph += 2 * Math.PI * f / sr;
        out[i] = (Math.sin(ph) * Math.exp(-t * 22) * 0.9 + (i < sr * 0.004 ? (r() * 2 - 1) * 0.5 : 0)) * gain;
      }
    } else if (type === 'whoosh') {
      var bw = bandpass(sr), D = dur / 1000;
      for (i = 0; i < n; i++) {
        t = i / sr;
        var q = Math.min(1, t / D);
        if (i % 32 === 0) { bw.setF(280 + 2300 * Math.sin(Math.PI * q), 0.9); }
        var en = Math.pow(Math.sin(Math.PI * q), 2);
        out[i] = bw.run(r() * 2 - 1) * en * 1.4 * gain;
      }
    } else if (type === 'ding') {
      for (i = 0; i < n; i++) {
        t = i / sr;
        var a = Math.min(1, t * 400) * Math.exp(-t * 3.2);
        out[i] = (Math.sin(2 * Math.PI * 1568 * t) * 0.55 + Math.sin(2 * Math.PI * 3136 * t) * 0.22 * Math.exp(-t * 4) + Math.sin(2 * Math.PI * 2349 * t) * 0.14) * a * gain;
      }
    }
    return out;
  }
  /** the whole track on one mono buffer of totalMs (soft-limited); volume 0..1 */
  function mix(track, totalMs, sr, volume) {
    sr = sr || 44100;
    var n = Math.max(1, Math.ceil(Math.max(1, totalMs) / 1000 * sr)), out = new Float32Array(n), vol = volume == null ? 0.4 : volume;
    (track || []).forEach(function (it) {
      if (TYPES.indexOf(it.type) < 0) { return; }
      var s = synth(it, sr), at = Math.round(it.startMs / 1000 * sr);
      for (var i = 0; i < s.length && at + i < n; i++) { if (at + i >= 0) { out[at + i] += s[i]; } }
    });
    for (var j = 0; j < n; j++) { var x = out[j] * vol * 1.4; out[j] = x / (1 + Math.abs(x)) * 1.1; }
    return out;
  }
  /** samples → AudioBuffer (OfflineAudioContext when there is one; else a plain buffer-like object) */
  function toBuffer(data, sr, opts) {
    opts = opts || {};
    var OAC = opts.OfflineAudioContext || (root && (root.OfflineAudioContext || root.webkitOfflineAudioContext));
    if (OAC) {
      var ctx = new OAC(1, data.length, sr), buf = ctx.createBuffer(1, data.length, sr);
      if (buf.copyToChannel) { buf.copyToChannel(data, 0); } else { buf.getChannelData(0).set(data); }
      var src = ctx.createBufferSource();
      src.buffer = buf; src.connect(ctx.destination); src.start(0);
      return Promise.resolve(ctx.startRendering());
    }
    return Promise.resolve({ sampleRate: sr, length: data.length, numberOfChannels: 1, duration: data.length / sr, getChannelData: function () { return data; } });
  }
  function render(track, totalMs, opts) {
    opts = opts || {};
    var sr = opts.sampleRate || 44100;
    return toBuffer(mix(track, totalMs, sr, opts.volume), sr, opts);
  }
  /** loudness (RMS) of samples — for checks */
  function rms(data) { var s = 0; for (var i = 0; i < data.length; i++) { s += data[i] * data[i]; } return Math.sqrt(s / Math.max(1, data.length)); }

  return { TYPES: TYPES, synth: synth, mix: mix, render: render, toBuffer: toBuffer, rms: rms };
}));
