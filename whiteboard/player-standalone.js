/**
 * ✏️ Whiteboard — the player inside an exported HTML file (whiteboard/share-export.js inlines this script after the
 * core and the engine). It reads the project from <script type="application/json" id="wb-data">, draws it with
 * SNEWhiteboardEngine.createPlayer and adds a small player UI: play / pause, a scrub bar, the time, captions on / off,
 * full screen, a scene list, the background music (a data: URL inside the project). Nothing is loaded from the network;
 * DOM is built with createElement / textContent only. window.SNEWhiteboardPlayerApp is the test hook.
 */
(function (root) {
  'use strict';
  if (typeof document === 'undefined') { return; }
  var W = root.SNEWhiteboard, E = root.SNEWhiteboardEngine;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) { return; }
      if (k === 'text') { n.textContent = String(v); } else if (k === 'class') { n.className = v; } else if (k.indexOf('on') === 0 && typeof v === 'function') { n.addEventListener(k.slice(2), v); } else { n.setAttribute(k, v === true ? '' : String(v)); }
    });
    (kids || []).forEach(function (c) { if (c != null) { n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); } });
    return n;
  }
  function fmt(ms) { ms = Math.max(0, Math.round(ms || 0)); var s = Math.floor(ms / 1000), m = Math.floor(s / 60); return m + ':' + ('0' + (s % 60)).slice(-2); }

  function start() {
    var data = document.getElementById('wb-data');
    if (!W || !E || !data) { document.body.appendChild(el('p', { text: 'This whiteboard video could not be loaded.' })); return; }
    var project;
    try { project = W.normalize(JSON.parse(data.textContent)); } catch (e) { document.body.appendChild(el('p', { text: 'The video data is damaged: ' + e.message })); return; }
    var S = W.sizeOf(project), capsOn = !!(project.captions && project.captions.on), hasNarration = project.scenes.some(function (s) { return String(s.narration || '').trim(); });
    document.title = project.title || 'Whiteboard';

    var stage = el('div', { class: 'wp-stage', role: 'img', 'aria-label': project.title || 'Whiteboard video' });
    var big = el('button', { class: 'wp-big', type: 'button', 'aria-label': 'Play', title: 'Play (Space)', text: '▶' });
    var wrap = el('div', { class: 'wp-stagewrap' }, [stage, big]);
    var list = el('nav', { class: 'wp-scenes', 'aria-label': 'Scenes' }, [el('h2', { text: 'Scenes' })]);
    var playBtn = el('button', { class: 'wp-btn wp-btn--main', type: 'button', text: '▶ Play', title: 'Play / pause (Space)' });
    var startBtn = el('button', { class: 'wp-btn', type: 'button', text: '⏮', title: 'From the start (Home)', 'aria-label': 'From the start' });
    var range = el('input', { class: 'wp-range', type: 'range', min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'Position' });
    var time = el('span', { class: 'wp-time', 'aria-live': 'off', text: '0:00 / 0:00' });
    var capBtn = el('button', { class: 'wp-btn' + (capsOn ? ' is-on' : ''), type: 'button', text: '💬 CC', title: 'Captions on / off (C)', 'aria-pressed': capsOn ? 'true' : 'false', hidden: !hasNarration });
    var fullBtn = el('button', { class: 'wp-btn', type: 'button', text: '⛶', title: 'Full screen (F)', 'aria-label': 'Full screen' });
    var bar = el('div', { class: 'wp-bar', role: 'toolbar', 'aria-label': 'Player' }, [startBtn, playBtn, range, time, capBtn, fullBtn]);
    var shell = el('div', { class: 'wp-shell' });
    document.body.appendChild(el('header', { class: 'wp-top' }, [el('h1', { text: project.title || 'Whiteboard' })]));
    document.body.appendChild(el('main', { class: 'wp-main' }, [wrap, list]));
    document.body.appendChild(bar);
    document.body.appendChild(el('div', { class: 'wp-foot', text: 'Space = play / pause · ← → = 5 s · Home = start · C = captions · F = full screen' }));
    void shell;

    var player = E.createPlayer(stage, project, { interactive: false });
    var music = null;
    if (project.music && project.music.src) { try { music = new Audio(project.music.src); music.volume = project.music.volume == null ? 0.3 : project.music.volume; } catch (e) { music = null; } }

    function fit() {
      var full = !!document.fullscreenElement, aw = wrap.clientWidth - (full ? 0 : 24), ah = wrap.clientHeight - (full ? 0 : 24);
      var k = Math.max(0.05, Math.min(aw / S.w, ah / S.h));
      stage.style.width = Math.round(S.w * k) + 'px'; stage.style.height = Math.round(S.h * k) + 'px';
    }
    var sceneBtns = [], poster = true;
    var tl = player.timeline();
    tl.scenes.forEach(function (e, i) {
      var s = project.scenes[i];
      var b = el('button', { class: 'wp-scene', type: 'button', title: s.narration || null, onclick: function () { seek(e.start); } }, [el('b', { text: String(i + 1) }), el('span', { text: s.title || ('Scene ' + (i + 1)) })]);
      sceneBtns.push(b); list.appendChild(b);
    });
    function label() {
      var on = player.isPlaying();
      playBtn.textContent = on ? '⏸ Pause' : '▶ Play';
      big.hidden = on;
    }
    function update(t) {
      var d = player.duration() || 1;
      time.textContent = fmt(t) + ' / ' + fmt(d);
      if (document.activeElement !== range) { range.value = String(Math.round(t / d * 1000)); }
      var cur = -1;
      tl.scenes.forEach(function (e, i) { if (t >= e.start) { cur = i; } });
      sceneBtns.forEach(function (b, i) { b.classList.toggle('is-on', i === cur); b.setAttribute('aria-current', i === cur ? 'true' : 'false'); });
    }
    // the sound effects (shared/whiteboard-motion.js + whiteboard/sfx.js, when the project has them on): rendered once
    // into an AudioBuffer, started at the player's time on play / seek
    var sfx = { buf: null, ctx: null, src: null, on: !!(project.sfx && project.sfx.on && E.renderSfx && root.SNEWhiteboardSfx) };
    if (sfx.on) { try { E.renderSfx(project).then(function (b) { sfx.buf = b; if (player.isPlaying()) { startSfx(); } }, function () { sfx.on = false; }); } catch (e) { sfx.on = false; } }
    function stopSfx() { if (sfx.src) { try { sfx.src.stop(); } catch (e) { /* stopped */ } sfx.src = null; } }
    function startSfx() {
      stopSfx();
      if (!sfx.buf || !player.isPlaying()) { return; }
      var AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) { return; }
      try {
        sfx.ctx = sfx.ctx || new AC();
        if (sfx.ctx.resume) { sfx.ctx.resume(); }
        var s = sfx.ctx.createBufferSource(); s.buffer = sfx.buf; s.connect(sfx.ctx.destination);
        s.start(sfx.ctx.currentTime, Math.max(0, player.time()) / 1000); sfx.src = s;
      } catch (e) { /* no sound */ }
    }
    function syncMusic() {
      if (player.isPlaying()) { startSfx(); } else { stopSfx(); }
      if (!music) { return; }
      try { music.currentTime = Math.min(player.time() / 1000, music.duration || 1e9); if (player.isPlaying()) { music.play().catch(function () { /* blocked until a click */ }); } else { music.pause(); } } catch (e) { /* no music */ }
    }
    function toggle() {
      if (player.isPlaying()) { player.pause(); } else { if (poster || player.time() >= player.duration() - 1) { player.seek(0); } poster = false; player.play(); }
      label(); syncMusic();
    }
    function seek(ms) { poster = false; player.seek(Math.max(0, Math.min(player.duration(), ms))); update(player.time()); syncMusic(); }
    function setCaptions(on) {
      capsOn = on;
      var t = player.time(), was = player.isPlaying();
      player.setProject(Object.assign({}, project, { captions: Object.assign({}, project.captions, { on: on }) }));
      player.seek(t); if (was) { player.play(); }
      capBtn.classList.toggle('is-on', on); capBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    function full() {
      if (document.fullscreenElement) { document.exitFullscreen().catch(function () { /* not full screen */ }); return; }
      if (wrap.requestFullscreen) { document.body.classList.add('wp-full'); wrap.requestFullscreen().catch(function () { document.body.classList.remove('wp-full'); }); }
    }
    player.on('time', update);
    player.on('end', function () { label(); syncMusic(); });
    playBtn.addEventListener('click', toggle);
    big.addEventListener('click', toggle);
    startBtn.addEventListener('click', function () { seek(0); });
    range.addEventListener('input', function () { seek(Number(range.value) / 1000 * player.duration()); });
    capBtn.addEventListener('click', function () { setCaptions(!capsOn); });
    fullBtn.addEventListener('click', full);
    document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement) { document.body.classList.remove('wp-full'); } fit(); });
    document.addEventListener('keydown', function (ev) {
      if (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) && ev.target !== range) { return; }
      if (ev.key === ' ' || ev.key === 'k' || ev.key === 'K') { ev.preventDefault(); toggle(); }
      else if (ev.key === 'ArrowRight' || ev.key === 'l' || ev.key === 'L') { if (ev.target !== range) { ev.preventDefault(); seek(player.time() + 5000); } }
      else if (ev.key === 'ArrowLeft' || ev.key === 'j' || ev.key === 'J') { if (ev.target !== range) { ev.preventDefault(); seek(player.time() - 5000); } }
      else if (ev.key === 'Home') { ev.preventDefault(); seek(0); }
      else if (ev.key === 'c' || ev.key === 'C') { if (hasNarration) { setCaptions(!capsOn); } }
      else if (ev.key === 'f' || ev.key === 'F') { full(); }
    });
    root.addEventListener('resize', fit);
    fit();
    // the first picture: the end of scene 1 (a still you can see before pressing play)
    var first = tl.scenes[0];
    player.seek(first ? Math.max(0, first.end - 1) : 0);
    update(player.time()); label();
    root.SNEWhiteboardPlayerApp = { player: player, project: project, toggle: toggle, seek: seek, setCaptions: setCaptions, time: function () { return player.time(); } };
  }
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', start); } else { start(); }
})(typeof self !== 'undefined' ? self : this);
