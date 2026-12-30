/**
 * ✏️ Whiteboard — example projects ("Start from an example"). Classic script (window.SNEWhiteboardStarters) +
 * module.exports for the tests.
 *
 * Every example is built in code from the content library's templates and characters (whiteboard/library.js,
 * SNEWhiteboardLibrary.build), so it always matches the library that is loaded. Each scene gets its own id prefix
 * (template element ids are unique per project), a spoken narration, a transition and a camera; the same cast of
 * characters comes back across the scenes of one example. Opening an example = a fresh copy (new ids) as a new project.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) { module.exports = api; }
  if (root) { root.SNEWhiteboardStarters = api; }
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  function core(o) { return (o && o.core) || (root && root.SNEWhiteboard) || null; }
  function lib(o) { return (o && o.lib) || (root && root.SNEWhiteboardLibrary) || null; }
  function str(x) { return x == null ? '' : String(x); }

  /** scene recipe: t = template id, then the template's options; n = narration; tr = transition; cam = camera */
  function S(t, title, items, n, o) { return Object.assign({ t: t, title: title, items: items || [], n: n }, o || {}); }

  var STARTERS = [
    { id: 'what-is-an-incident', emoji: '🚨', title: 'What is an incident?', description: 'A short explainer for new service desk agents: what counts as an incident and how it gets fixed.',
      board: 'white', accent: '#e20074', cast: ['agent', 'customer'],
      scenes: [
        S('title-card', 'What is an incident?', ['A two-minute guide'], 'What is an incident, exactly? Let’s find out together in two minutes.', { character: 'agent', cam: 'zoom-in' }),
        S('statement', 'Something stopped working', ['An unplanned interruption to a service — or a drop in its quality'], 'An incident is anything that interrupts a service you rely on, or makes it worse than it should be.', { tr: 'wipe' }),
        S('comparison', 'Incident or request?', ['Incident: email is down', 'Request: I need a new laptop'], 'Careful: a broken email server is an incident. Asking for a new laptop is a request, not an incident.', { tr: 'pan' }),
        S('process', 'From New to Resolved', ['Log', 'Categorise', 'Prioritise', 'Resolve', 'Close'], 'Every incident follows the same path. We log it, categorise it, set a priority, resolve it and finally close it.', { tr: 'wipe', cam: 'follow' }),
        S('team', 'Who is involved?', ['Caller — reports it', 'Agent — fixes it', 'Manager — keeps watch'], 'The caller tells us what is wrong, the agent fixes it, and the manager keeps an eye on the big ones.', { character: 'customer', tr: 'fade' }),
        S('cta', 'Report it early!', ['The earlier we know, the faster we fix it'], 'So if something breaks, report it early. The sooner we know, the sooner it is fixed.', { character: 'agent', tr: 'erase' })
      ] },
    { id: 'change-request-flow', emoji: '🔁', title: 'How a change request flows', description: 'The life of a change request — from the idea to the review — in five scenes.',
      board: 'paper', accent: '#2563eb', cast: ['developer', 'manager'],
      scenes: [
        S('title-card', 'How a change request flows', ['From idea to review'], 'Here is how a change request keeps a live system safe — from the first idea to the review.', { character: 'developer' }),
        S('timeline', 'The change lifecycle', ['New', 'Assess', 'Authorise', 'Implement', 'Review'], 'A change moves through five stages: new, assess, authorise, implement and review.', { tr: 'wipe', cam: 'follow' }),
        S('pros-cons', 'Normal, standard or emergency?', ['+ Standard: pre-approved and low risk', '+ Normal: planned and reviewed', '- Emergency: only when service is down'], 'Standard changes are pre-approved. Normal changes are planned and reviewed. Emergency changes are only for when a service is already down.', { tr: 'pan' }),
        S('checklist', 'Before you implement', ['Risk assessed', 'Approvals in place', 'Backout plan ready', 'Users informed'], 'Before anything goes live, check the risk, the approvals, the backout plan and that users know what is coming.', { tr: 'fade' }),
        S('cta', 'Review every change', ['Did it work? What did we learn?'], 'And afterwards, review it. Did it work, and what did we learn for next time?', { character: 'manager', tr: 'erase' })
      ] },
    { id: 'service-desk-60s', emoji: '🎧', title: 'Our service desk in 60 s', description: 'A one-minute introduction to the service desk: channels, numbers and how to reach us.',
      board: 'white', accent: '#e20074', cast: ['agent', 'customer'],
      scenes: [
        S('title-card', 'Our service desk in 60 seconds', ['Here to help, every day'], 'Meet your service desk. Here is everything you need to know, in one minute.', { character: 'agent', cam: 'zoom-in' }),
        S('hub-spoke', 'How to reach us', ['Portal', 'Chat', 'Phone', 'Email'], 'You can reach us in four ways: the portal, the chat, the phone or by email.', { center: 'Service desk', tr: 'wipe' }),
        S('stats', 'Last month', [{ number: '4,200', text: 'tickets solved' }, { number: '92%', text: 'happy users' }, { number: '9 min', text: 'average answer' }], 'Last month we solved four thousand two hundred tickets, ninety-two percent of users were happy, and we answered in nine minutes on average.', { tr: 'pan' }),
        S('qa', 'Quick question?', ['Q: Where do I start?', 'A: Open the portal and search first'], 'Got a quick question? Start in the portal and search — the answer is often already there.', { tr: 'fade' }),
        S('cta', 'We are here for you', ['Open the portal today'], 'So open the portal today. We are here for you.', { character: 'customer', tr: 'erase' })
      ] },
    { id: 'onboarding-first-week', emoji: '👋', title: 'Onboarding: your first week', description: 'A friendly welcome video for new joiners: what happens on each day of the first week.',
      board: 'grid', accent: '#16a34a', cast: ['waving', 'manager'],
      scenes: [
        S('title-card', 'Welcome aboard!', ['Your first week'], 'Welcome aboard! Let’s walk through what your first week will look like.', { character: 'waving', cam: 'zoom-in' }),
        S('timeline', 'Day by day', ['Day 1: say hello', 'Day 2: set up', 'Day 3: learn the tools', 'Day 5: first task'], 'On day one you meet the team. Day two is set-up. On day three you learn the tools, and by day five you take your first task.', { tr: 'wipe', cam: 'follow' }),
        S('team', 'Your people', ['Manager — your goals', 'Buddy — your questions', 'IT — your laptop'], 'Your manager helps with your goals, your buddy answers your questions, and IT takes care of your laptop.', { character: 'manager', tr: 'pan' }),
        S('checklist', 'By Friday', ['Laptop working', 'Accounts active', 'Coffee with your buddy', 'First task done'], 'By Friday your laptop works, your accounts are active, you have had coffee with your buddy and finished your first task.', { tr: 'fade' }),
        S('cta', 'Ask anything', ['There are no silly questions'], 'And remember: ask anything. There are no silly questions in your first week.', { character: 'waving', tr: 'erase' })
      ] },
    { id: 'spot-a-phishing-mail', emoji: '🎣', title: 'Cyber-security: spot a phishing mail', description: 'Security awareness in five scenes: the warning signs of phishing and what to do.',
      board: 'chalk', accent: '#f9a8d4', cast: ['thinking', 'confused'],
      scenes: [
        S('title-card', 'Spot a phishing mail', ['Thirty seconds that keep us safe'], 'Let’s learn to spot a phishing mail. One click on the wrong link can cost a lot — thirty seconds keep us safe.', { character: 'thinking', cam: 'zoom-in' }),
        S('checklist', 'Warning signs', ['Urgent or scary tone', 'Strange sender address', 'Unexpected attachment', 'A link that looks odd'], 'Watch for the warning signs: an urgent tone, a strange sender, an attachment you did not expect, or a link that looks odd.', { tr: 'wipe' }),
        S('problem-solution', 'Not sure?', ['Clicking the link to check', 'Hover first, then report it'], 'Not sure about a mail? Don’t click to check. Hover over the link first, and report it if it looks wrong.', { tr: 'pan' }),
        S('process', 'Report it', ['Don’t click', 'Report phishing', 'Delete the mail'], 'Don’t click anything. Use the report button, then delete the mail. That’s it.', { tr: 'fade', cam: 'follow' }),
        S('cta', 'Think before you click', ['You are our best firewall'], 'Think before you click. You are our best firewall.', { character: 'confused', tr: 'erase' })
      ] },
    { id: 'idea-to-release-agile', emoji: '🚀', title: 'From idea to release (agile)', description: 'How an idea becomes a release in an agile team: backlog, sprints, review and feedback.',
      board: 'white', accent: '#2563eb', cast: ['developer', 'team'],
      scenes: [
        S('title-card', 'From idea to release', ['The agile way'], 'An idea is where every great product starts. Here is how an agile team turns one into a release.', { character: 'idea', cam: 'zoom-in' }),
        S('funnel', 'From many ideas to a plan', ['All ideas', 'Backlog', 'Sprint plan'], 'We collect all the ideas, keep the best ones in the backlog, and pick a few for the next sprint.', { tr: 'wipe' }),
        S('cycle', 'One sprint', ['Plan', 'Build', 'Test', 'Review'], 'Each sprint is a short loop: plan, build, test and review — then start again.', { center: 'Two weeks', tr: 'pan', cam: 'follow' }),
        S('before-after', 'Why it works', ['One big launch after a year', 'Small releases every two weeks'], 'Instead of one big launch after a year, we ship small releases every two weeks.', { tr: 'fade' }),
        S('stats', 'What we measure', [{ number: '2 wk', text: 'sprint length' }, { number: '30', text: 'story points' }, { number: '1', text: 'release per sprint' }], 'We keep sprints at two weeks, plan around thirty story points, and ship one release each time.', { tr: 'pan' }),
        S('cta', 'Ship, learn, repeat', ['Feedback makes the next sprint better'], 'Ship it, learn from the feedback, and repeat. That is agile.', { character: 'team', tr: 'erase' })
      ] },
    { id: 'customer-service-journey', emoji: '🤝', title: 'Customer service journey', description: 'The customer’s journey from the first question to a happy ending — and where we help.',
      board: 'paper', accent: '#e20074', cast: ['customer', 'agent'],
      scenes: [
        S('title-card', 'The customer journey', ['From question to happy ending'], 'Every customer has a journey. Let’s follow one, from the first question to a happy ending.', { character: 'customer', cam: 'zoom-in' }),
        S('timeline', 'The journey', ['Question', 'First contact', 'Solution', 'Follow-up'], 'It starts with a question, then the first contact, a solution, and a friendly follow-up.', { tr: 'wipe', cam: 'follow' }),
        S('before-after', 'Make it easy', ['Waiting on hold for twenty minutes', 'A chat answer in two minutes'], 'Nobody likes waiting on hold for twenty minutes. A chat answer in two minutes feels very different.', { tr: 'pan' }),
        S('pyramid', 'What customers value', ['Being understood', 'A quick answer', 'A solution that lasts'], 'Customers want a solution that lasts, a quick answer, and above all to feel understood.', { tr: 'fade' }),
        S('cta', 'Every contact counts', ['Make the next one great'], 'Every single contact counts. Let’s make the next one great.', { character: 'agent', tr: 'erase' })
      ] },
    { id: 'product-launch-teaser', emoji: '✨', title: 'Product launch teaser', description: 'A short, energetic teaser for a product launch: the problem, the reveal and the date.',
      board: 'white', accent: '#e20074', cast: ['presenting', 'celebrating'],
      scenes: [
        S('statement', 'Tired of switching tools?', ['Ten apps, five logins, one tired team'], 'Tired of switching between ten apps and five logins every single day?', { cam: 'zoom-in' }),
        S('problem-solution', 'There is a better way', ['Everything in different places', 'One place for all of it'], 'There is a better way. Instead of everything in different places, get one place for all of it.', { tr: 'wipe' }),
        S('title-card', 'Introducing One Hub', ['Your work, in one place'], 'Introducing One Hub. Your work, in one place.', { character: 'presenting', tr: 'fade', cam: 'zoom-in' }),
        S('stats', 'Built for speed', [{ number: '1', text: 'login' }, { number: '50%', text: 'less clicking' }, { number: '0', text: 'tool switching' }], 'One login, half the clicking, and no more switching between tools.', { tr: 'pan' }),
        S('cta', 'Coming on 1 March', ['Be the first to try it'], 'Coming on the first of March. Be the first to try it!', { character: 'celebrating', tr: 'erase' })
      ] }
  ];

  /** the transition of a recipe on this core (falls back when the core doesn't know it) */
  function transitionOf(W, tr, i) {
    if (!i) { return 'none'; }
    var list = (W && W.TRANSITIONS) || ['none', 'wipe', 'pan', 'erase', 'fade'];
    return list.indexOf(tr) >= 0 ? tr : (list.indexOf('fade') >= 0 ? 'fade' : 'none');
  }
  function cameraOf(W, cam) {
    var list = (W && W.CAMERAS) || ['static'];
    return list.indexOf(cam) >= 0 ? cam : 'static';
  }
  /** the first character of the list the library has (so a missing one never breaks an example) */
  function characterOf(L, want, fallbacks) {
    var have = {};
    ((L && L.list && L.list('character')) || []).forEach(function (c) { have[c.id] = 1; });
    var all = [want].concat(fallbacks || []);
    for (var i = 0; i < all.length; i++) { if (all[i] && have[all[i]]) { return all[i]; } }
    return null;
  }
  function templateIds(L) { var o = {}; ((L && L.list && L.list('template')) || []).forEach(function (t) { o[t.id] = t; }); return o; }

  function list() {
    return STARTERS.map(function (s) { return { id: s.id, emoji: s.emoji, title: s.title, description: s.description, scenes: s.scenes.length, board: s.board }; });
  }
  function get(id) { return STARTERS.filter(function (s) { return s.id === id; })[0] || null; }

  /**
   * a complete project of an example (normalised; new ids every time). opts {core, lib, size, font}
   * → project with `meta.starter` dropped by normalise; the scenes keep their template layout.
   */
  function build(id, opts) {
    opts = opts || {};
    var W = core(opts), L = lib(opts), d = get(id);
    if (!d) { throw new Error('Unknown example: ' + id); }
    if (!W) { throw new Error('The whiteboard core is not loaded.'); }
    var size = opts.size || 'hd', tpls = templateIds(L);
    var font = opts.font || (W.hasHandFont && W.hasHandFont() ? 'hand-stroke' : 'hand');
    var palette = (W.DEFAULT_PALETTE || []).slice();
    if (d.board === 'chalk') { palette = ['#f3f6ef', d.accent, '#93c5fd', '#86efac', '#fde68a', '#fca5a5']; } else if (palette.length) { palette[1] = d.accent; }
    var stamp = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    var scenes = d.scenes.map(function (r, i) {
      var pre = 'x' + stamp + 's' + (i + 1);
      var sc;
      if (L && L.build && tpls[r.t]) {
        var o = { size: size, palette: palette, font: font, accent: d.accent, title: r.title, items: r.items, idPrefix: pre, narration: r.n };
        if (r.center) { o.center = r.center; }
        if (r.character) { o.character = characterOf(L, r.character, d.cast.concat(['standing', 'presenting'])); }
        sc = L.build(r.t, o);
      } else {
        // no library: a plain title + the items as text (still a complete, playable example)
        var els = [{ id: pre + 't', kind: 'text', text: r.title, size: 96, align: 'center', effect: 'write' }];
        r.items.forEach(function (it, k) { els.push({ id: pre + 'i' + k, kind: 'text', text: typeof it === 'string' ? it : str(it.number) + ' ' + str(it.text), size: 56, align: 'center', effect: 'write' }); });
        sc = { title: r.title, narration: r.n, elements: els };
      }
      // the scene title is written right away (its narration cue would leave the board empty until the word is spoken)
      var els = sc.elements.map(function (e) { return /-titled*$/.test(str(e.id)) ? Object.assign({}, e, { cue: null }) : e; });
      return { id: pre, title: r.title, narration: r.n, transition: transitionOf(W, r.tr, i), camera: cameraOf(W, r.cam), elements: els, holdMs: 1400 };
    });
    var p = W.normalize({ title: d.title, size: size, board: d.board, hand: d.board === 'chalk' ? 'chalk' : 'marker', font: font, palette: palette,
      style: { sketch: d.board === 'chalk' ? 0.55 : 0.5, texture: null, seed: 1 + (d.id.length * 7) % 97 }, captions: { on: false, style: 'subtitle' }, scenes: scenes });
    return p;
  }

  /** layout problems of an example: [{scene, type, a, b}] (empty = everything fits on the board without overlaps) */
  function check(project, opts) {
    var L = lib(opts), out = [];
    if (!L || !L.checkLayout) { return out; }
    (project.scenes || []).forEach(function (s, i) {
      L.checkLayout(s, project.size).forEach(function (x) { out.push(Object.assign({ scene: i }, x)); });
    });
    return out;
  }

  /** a thumbnail (SVG data URL) of an example's first scene, fully drawn, without the hand */
  function thumbnail(project, opts) {
    opts = opts || {};
    var W = core(opts), E = opts.engine || (root && root.SNEWhiteboardEngine);
    if (!W || !E || !E.frameSvg) { return ''; }
    var p = Object.assign({}, project, { hand: 'none', scenes: [project.scenes[opts.scene || 0] || project.scenes[0]], captions: { on: false, style: 'bar' } });
    var tl = W.projectTimeline(p), end = tl.scenes[0] ? tl.scenes[0].end - 1 : 0, Sz = W.sizeOf(p), w = opts.width || 360;
    var svg = E.frameSvg(p, end, { width: w, height: Math.round(w * Sz.h / Sz.w) });
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  return { STARTERS: STARTERS, list: list, get: get, build: build, check: check, thumbnail: thumbnail };
});
