/**
 * Leak Guard — finds secrets and personal data in text before it is sent to an AI provider.
 * Pure string work, no network. Loaded in the service worker (importScripts), the side panel
 * and content scripts; exposes self.SNELeakGuard (and module.exports for tests).
 *
 * Settings (chrome.storage.local, key sne_leak_guard):
 *   { mode: 'off' | 'warn' | 'redact', categories: { secrets, personal, network }, detectors?: { id: bool } }
 *   warn   → chat / Field Assist ask before sending (Redact and send / Send as is / Cancel)
 *   redact → every request is redacted in the service worker, without asking
 *   pseudonymize → 🎭 every request gets consistent tokens per value ([EMAIL_1], [PERSON_2] …; with
 *            pseudo.sysIds / pseudo.numbers also format-keeping fake sys_ids / record numbers); the service
 *            worker keeps the map for that one request and puts the real values back into the answer
 *            (createSession / pseudonymize / pseudonymizeMessages / unmap / unmapDeep / createUnmapStream)
 *   A category switched off turns all its detectors off; a detector switch refines inside an enabled
 *   category. A missing `detectors` object (older settings) means the defaults of DETECTORS.
 *
 * Low false positives matter more than recall: ambiguous patterns are keyword-anchored, numbers with a
 * check digit are validated (Luhn, mod-97, Verhoeff, ISO 7064, ICAO 7-3-1), and sys_ids, GUIDs, record
 * numbers (INC0010001 …), dates and version strings are never flagged.
 */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'sne_leak_guard';
  // ⏸ "Skip Leak Guard for this session": chrome.storage.local {on: true, at} — removed by the service worker when the
  // browser starts (runtime.onStartup), so it lasts until the browser is closed. Local (not session) storage, so content
  // scripts see it and its change events too. A company policy that forces a mode still wins (normalize).
  var SKIP_KEY = 'sne_leak_guard_skip';
  var skipOn = false;
  try {
    if (root.chrome && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(SKIP_KEY, function (d) { void (chrome.runtime && chrome.runtime.lastError); skipOn = !!(d && d[SKIP_KEY] && d[SKIP_KEY].on); });
      if (chrome.storage.onChanged) {
        chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'local' && ch[SKIP_KEY]) { skipOn = !!(ch[SKIP_KEY].newValue && ch[SKIP_KEY].newValue.on); } });
      }
    }
  } catch (e) { /* no storage here */ }
  /** True while Leak Guard is skipped for this browser session (and no policy forces it). */
  function skipActive() { return skipOn && !policyForced(); }
  /** A company policy that sets a Leak Guard mode floor: then it can't be skipped. */
  function policyForced() {
    var M = root.SNEManaged;
    try { return !!(M && M.current && M.current() && M.leakGuardMode('off', M.current()) !== 'off'); } catch (e) { return false; }
  }
  /** Skips (on) / resumes (off) Leak Guard until the browser closes → Promise<boolean> (false when a policy refuses it). */
  function setSkip(on) {
    return new Promise(function (resolve) {
      if (on && policyForced()) { resolve(false); return; }
      skipOn = !!on;
      try {
        if (on) { var o = {}; o[SKIP_KEY] = { on: true, at: Date.now() }; chrome.storage.local.set(o, function () { resolve(true); }); }
        else { chrome.storage.local.remove(SKIP_KEY, function () { resolve(true); }); }
      } catch (e) { resolve(true); }
    });
  }
  var CATEGORIES = ['secrets', 'personal', 'network'];

  // Values after "password=" etc. that are code or placeholders, not real secrets
  var PLACEHOLDER_RE = /^(?:null|undefined|true|false|none|empty|string|password|secret|token|value|xxx+|\*+|•+|\.{3,}|<[^>]*>|\[[^\]]*\]|\{[^}]*\}|\$\{.*|\$[A-Z_]+|%[A-Z_]+%|your[_-].*|changeme|example|redacted.*|\[redacted.*)$/i;

  function looksLikeCode(value, quoted) {
    if (PLACEHOLDER_RE.test(value)) return true;
    if (/[()]/.test(value)) return true; // gs.getProperty(...), getPassword()
    if (!quoted) {
      // member chains (current.password, this.token) or plain variable names without digits
      if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value)) return true;
      if (/^[A-Za-z_$][A-Za-z_$]*$/.test(value)) return true;
    }
    return false;
  }

  // ── check digits ───────────────────────────────────────────────────
  function luhn(digits) {
    var sum = 0;
    var dbl = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var d = digits.charCodeAt(i) - 48;
      if (dbl) { d *= 2; if (d > 9) d -= 9; }
      sum += d;
      dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  function ibanValid(raw) {
    var s = raw.replace(/\s+/g, '').toUpperCase();
    if (s.length < 15 || s.length > 34) return false;
    s = s.slice(4) + s.slice(0, 4);
    var rem = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      var v = c >= 65 ? String(c - 55) : s.charAt(i);
      for (var j = 0; j < v.length; j++) rem = (rem * 10 + (v.charCodeAt(j) - 48)) % 97;
    }
    return rem === 1;
  }

  var VH_D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],
    [4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],
    [8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
  var VH_P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],
    [9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
  /** Verhoeff check (Aadhaar): true when the last digit is the right check digit. */
  function verhoeff(digits) {
    var c = 0;
    var s = String(digits);
    for (var i = 0; i < s.length; i++) {
      c = VH_D[c][VH_P[i % 8][s.charCodeAt(s.length - 1 - i) - 48]];
    }
    return c === 0;
  }

  /** German Steuer-ID: 11 digits, no leading 0, one digit repeated (2× or 3×) in the first 10, ISO 7064 MOD 11,10. */
  function steuerIdValid(raw) {
    var s = String(raw).replace(/[\s\/]/g, '');
    if (!/^[1-9]\d{10}$/.test(s)) return false;
    var counts = {};
    for (var i = 0; i < 10; i++) counts[s.charAt(i)] = (counts[s.charAt(i)] || 0) + 1;
    var rep = 0;
    var bad = false;
    Object.keys(counts).forEach(function (k) {
      if (counts[k] === 2 || counts[k] === 3) rep++;
      else if (counts[k] > 3) bad = true;
    });
    if (bad || rep !== 1) return false;
    var product = 10;
    for (var j = 0; j < 10; j++) {
      var sum = (s.charCodeAt(j) - 48 + product) % 10;
      if (sum === 0) sum = 10;
      product = (sum * 2) % 11;
    }
    var check = 11 - product;
    if (check === 10) check = 0;
    return check === s.charCodeAt(10) - 48;
  }

  /** ICAO 9303 check digit (weights 7, 3, 1) over `body`; returns the digit. */
  function icaoDigit(body) {
    var w = [7, 3, 1];
    var sum = 0;
    var s = String(body).toUpperCase();
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      var v = c >= 65 ? c - 55 : c === 60 ? 0 : c - 48; // '<' = 0
      sum += v * w[i % 3];
    }
    return sum % 10;
  }

  /** UK NHS number: 10 digits, weights 10…2 over the first 9, check = 11 − (sum mod 11) (11 → 0, 10 = invalid). */
  function nhsValid(raw) {
    var s = String(raw).replace(/[\s-]/g, '');
    if (!/^\d{10}$/.test(s) || /^(\d)\1{9}$/.test(s)) return false;
    var sum = 0;
    for (var i = 0; i < 9; i++) sum += (s.charCodeAt(i) - 48) * (10 - i);
    var c = 11 - (sum % 11);
    if (c === 11) c = 0;
    return c !== 10 && c === s.charCodeAt(9) - 48;
  }
  /** Canadian SIN: 9 digits, Luhn, never 0… / 8… (not issued). */
  function sinValid(raw) {
    var s = String(raw).replace(/[\s-]/g, '');
    return /^[1-79]\d{8}$/.test(s) && luhn(s);
  }
  /** French INSEE / NIR: 13 characters (Corsica 2A → 19, 2B → 18) + a 2-digit key = 97 − (number mod 97). */
  function inseeValid(raw) {
    var s = String(raw).replace(/\s/g, '').toUpperCase();
    if (!/^[12]\d{4}(?:\d{2}|2[AB])\d{6}\d{2}$/.test(s)) return false;
    var body = s.slice(0, 13).replace('2A', '19').replace('2B', '18');
    var rem = 0;
    for (var i = 0; i < body.length; i++) rem = (rem * 10 + (body.charCodeAt(i) - 48)) % 97;
    return 97 - rem === Number(s.slice(13));
  }

  function digitCount(s) { return (s.match(/\d/g) || []).length; }
  function hasDigit(s) { return /\d/.test(s); }

  // Case-insensitive keyword part inside an otherwise case-sensitive regex: 'name' → [nN][aA][mM][eE]
  function ci(word) {
    return word.replace(/[a-z]/gi, function (ch) { return '[' + ch.toLowerCase() + ch.toUpperCase() + ']'; });
  }

  var MONTHS = '(?:Jan|Feb|M[aä]r|Apr|Ma[iy]|Jun|Jul|Aug|Sep|O[ck]t|Nov|De[cz])[a-zäé]*\\.?';
  var DATE = '(\\d{1,2}[.\\/-]\\d{1,2}[.\\/-](?:\\d{4}|\\d{2})|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\.? ' + MONTHS + ' \\d{4}|' + MONTHS + ' \\d{1,2},? \\d{4})';
  // Not inside a GUID / sys_id with dashes ("…a1b2-1234-5678-…")
  var NOT_GUID_BEFORE = '(?<![0-9A-Fa-f]-)';
  var NOT_GUID_AFTER = '(?!-[0-9A-Fa-f])';

  var PUBLIC_SN_HOSTS = /^(?:www|docs|developer|community|store|support|signon|nowlearning|learning|partnerportal|status|hi|servicenow|careers|investors|blogs|events)\./i;

  // ── person names ──
  // A name word: capital + lower case letters (any script with case), O'Brien, Jean-Luc, McDonald; never "Tuter's".
  var NAME_WORD = '\\p{Lu}(?:\\p{Ll}|[\'’](?=\\p{Lu}))(?:\\p{L}|-(?=\\p{Lu})|[\'’](?=\\p{L}{2}))*';
  var NAME_PARTICLE = '(?:van|von|der|den|de|del|della|da|di|du|le|la|zu|ten|ter|bin|al)';
  var NAME_SEQ = '(' + NAME_WORD + '(?:[ \\t]+(?:' + NAME_PARTICLE + '[ \\t]+){0,2}' + NAME_WORD + '){0,3})';
  // Words that end a name (labels, teams, systems, days, months …): "Assigned to: Service Desk" is no name
  var NAME_STOP = {};
  ('monday tuesday wednesday thursday friday saturday sunday january february march april may june july august ' +
    'september october november december today tomorrow yesterday now new north south east west united world ' +
    'team teams group groups support service services desk helpdesk help admin admins administrator administrators ' +
    'system systems network networks operations ops security it hr human resources manager management integration ' +
    'integrations user users guest default change changes incident incidents problem problems request requests task ' +
    'tasks hardware software database application applications app apps server servers center centre engineering ' +
    'development sales finance infrastructure cloud platform global level tier queue board unassigned none unknown ' +
    'customer customers client clients vendor vendors department office facilities workflow flow script job jobs ' +
    'scheduled automation automated bot virtual agent agents account accounts control portal catalog catalogue ' +
    'knowledge base servicenow microsoft google amazon aws azure sap oracle ibm windows linux outlook slack jira ' +
    'excel teams owner approver caller assigned opened created updated resolved closed requested reported approved ' +
    'submitted raised logged work note notes comment comments by to for from dear hi hello hey regards thanks thank ' +
    'best cheers sincerely please the this that all any everyone everybody nobody someone me you your my our their ' +
    'his her its we they mr mrs ms dr prof sir madam inc ltd gmbh ag llc corp company corporation').split(' ')
    .forEach(function (w) { NAME_STOP[w] = true; });
  // Everyday English / ServiceNow words that are record names, not people ("name": "Clone of Case summarization",
  // "Complaint", "Skill"): a candidate made of them is no person name. Surnames that are also words (Baker, King,
  // Rose …) are left out on purpose.
  ('case cases complaint complaints clone clones copy skill skills summary summarization summarize summaries record ' +
    'records item items order orders offering offerings product products specification catalog request report reports ' +
    'dashboard dashboards widget widgets page pages form forms list lists view views table tables field fields column ' +
    'columns choice choices option options value values rule rules policy policies action actions event events ' +
    'notification notifications email template templates message messages error errors warning warnings info debug ' +
    'log logs test tests suite step steps result results check checks status state type types category categories ' +
    'priority impact urgency severity risk plan plans schedule trigger triggers condition conditions config configuration ' +
    'settings setting property properties module modules menu menus role roles acl acls access permission permissions ' +
    'scope scopes update updates set sets version versions release releases deployment build package import export ' +
    'transform map maps source target data model models engine engines utility utilities util utils helper helpers ' +
    'handler handlers processor processors provider providers factory builder client controller service ' +
    'include includes api apis ajax rest soap web http endpoint connection connections credential credentials ' +
    'instance instances node nodes cluster cache index search query queries filter filters sort count total ' +
    'default draft active inactive published retired pending approved rejected cancelled canceled complete completed ' +
    'open closed resolved new old main primary secondary basic advanced standard custom global local public private ' +
    'demo sample example test testing dev prod production staging uat sandbox lab training ' +
    'now assist assistant ai agentic genai llm prompt prompts chat conversation conversations topic topics intent ' +
    'virtual knowledge article articles faq guide guides document documents attachment attachments file files image ' +
    'images video audio text title description short long name names label labels key keys id number numbers code ' +
    'script scripts function functions method methods class classes object objects array string boolean integer date ' +
    'time datetime duration week month year day hour minute second quarter fiscal annual daily weekly monthly ' +
    'deactivate activate deactivated activated enable enabled disable disabled delete deleted create created edit ' +
    'save submit cancel approve reject assign assigned escalate escalation resolve close reopen review reviewer ' +
    'contract contracts asset assets license licenses cost costs budget invoice payment billing purchase vendor ' +
    'location locations site sites building room region country city address phone mobile desktop laptop device ' +
    'devices printer printers monitor monitoring alert alerts outage outages maintenance backup restore recovery ' +
    'error deactivating activating summarizing').split(' ').forEach(function (w) { NAME_STOP[w] = true; });
  // Code identifiers are never people: camelCase / PascalCase with an inner capital ("NowAssistInVAAdminConsoleUtil",
  // "CustomerPushActionUtils"), runs of capitals, digits / underscores, or a technical ending. Mc / Mac / O' / D' names
  // (McDonald, MacLeod, O'Brien, D'Angelo) stay names.
  var TECH_END_RE = /(util|utils|engine|checker|helper|handler|processor|provider|factory|builder|manager|service|services|controller|client|api|ajax|script|include|config|configuration|widget|action|policy|rule|metrics|console|admin|loader|parser|mapper|adapter|wrapper|validator|generator|scheduler|listener|worker|bridge|proxy|router|store|model|table)$/i;
  function personWord(w) {
    var core = String(w).replace(/^(Mc|Mac|O['’]|D['’])/, '');
    if (/[0-9_]/.test(w)) { return false; }
    if (/\p{Ll}\p{Lu}/u.test(core)) { return false; }          // inner capital: camelCase / PascalCase
    if (/\p{Lu}{2}/u.test(w)) { return false; }                 // "VA", "AI", "HR" inside or as the word
    if (w.length > 4 && TECH_END_RE.test(w) && !/^(Mac|Mc)/.test(w)) { return false; }
    return true;
  }
  var PARTICLE_RE = new RegExp('^' + NAME_PARTICLE + '$');
  var LABEL_AT = '(?<![\\p{L}\\p{N}_])';
  function labelAlt(list) { return '(?:' + list.map(ci).join('|') + ')'; }
  // Labels after which a name follows (case-insensitive label; the colon is optional: "opened by Abel Tuter")
  var NAME_LABELS_FREE = ['caller[ _]?id', 'caller', 'assigned[ _]to', 'opened[ _]by', 'requested[ _]for', 'requested[ _]by',
    'resolved[ _]by', 'closed[ _]by', 'created[ _]by', 'updated[ _]by', 'reported[ _]by', 'approved[ _]by',
    'submitted[ _]by', 'raised[ _]by', 'logged[ _]by', 'work[ _]notes?[ _]by', 'comments?[ _]by', 'sys[ _]created[ _]by',
    'sys[ _]updated[ _]by'];
  // Plain nouns: only with ":" / "=" (JSON keys too), so "User Account Control" is no name
  var NAME_LABELS_COLON = ['approver', 'manager', 'user', 'contact', 'owner', 'agent', 'technician', 'from', 'to', 'cc'];
  // Explicit person-name labels: a single word counts too ("First name: Jane")
  var NAME_LABELS_NAME = ['first[ _]name', 'last[ _]name', 'given[ _]name', 'surname', 'vorname', 'nachname'];
  // "name" on its own labels every kind of record (script includes, skills, groups …): at least two person-like words
  var NAME_LABELS_NAME2 = ['full[ _]name', 'display[ _]name', 'name'];
  var SEP_COLON = '["\']?[ \\t]*[:=][ \\t]*["\']?[ \\t]*';
  var SEP_FREE = '(?:' + SEP_COLON + '|[ \\t]+["\']?)';

  /** Trims a name candidate at the first stop word → {value, offset} or null (fewer than `min` name words). */
  function namePick(min) {
    return function (m) {
      var seq = m[1];
      if (!seq) { return null; }
      var re = /\S+/g, w, keptEnd = 0, words = 0, lastNameEnd = 0;
      while ((w = re.exec(seq))) {
        var lw = w[0].toLowerCase();
        if (PARTICLE_RE.test(lw)) { continue; }
        if (NAME_STOP[lw] || !personWord(w[0])) { break; }
        words++;
        lastNameEnd = w.index + w[0].length;
        keptEnd = lastNameEnd;
      }
      if (words < min || !keptEnd) { return null; }
      return { value: seq.slice(0, keptEnd), offset: m[0].length - seq.length };
    };
  }
  var NAME_RULES = [
    { re: new RegExp(LABEL_AT + labelAlt(NAME_LABELS_NAME) + SEP_COLON + NAME_SEQ, 'gu'), pick: namePick(1) },
    { re: new RegExp(LABEL_AT + labelAlt(NAME_LABELS_NAME2) + SEP_COLON + NAME_SEQ, 'gu'), pick: namePick(2) },
    { re: new RegExp(LABEL_AT + labelAlt(NAME_LABELS_FREE) + SEP_FREE + NAME_SEQ, 'gu'), pick: namePick(2) },
    { re: new RegExp(LABEL_AT + labelAlt(NAME_LABELS_COLON) + SEP_COLON + NAME_SEQ, 'gu'), pick: namePick(2) },
    // greetings: "Hi Beth," "Dear Abel Tuter,"
    { re: new RegExp(LABEL_AT + labelAlt(['dear', 'hi', 'hello', 'hey', 'hallo', 'liebe', 'lieber']) + '[ \\t]+' + NAME_SEQ +
      '(?=[ \\t]*(?:[,!:]|\\r?\\n|$))', 'gu'), pick: namePick(1) },
    // sign-offs: "Regards,\nFred Luddy" (the name alone on its line)
    { re: new RegExp(LABEL_AT + labelAlt(['regards', 'best regards', 'kind regards', 'thanks', 'thank you', 'cheers', 'best',
      'sincerely', 'viele grüße', 'beste grüße', 'grüße', 'gruß', 'mit freundlichen grüßen']) + '[ \\t]*[,!.]?[ \\t]*\\r?\\n[ \\t]*' +
      NAME_SEQ + '(?=[ \\t]*(?:\\r?\\n|$))', 'gu'), pick: namePick(1) }
  ];

  // "abel.tuter@…", "abel_tuter@…" → "Abel Tuter" (only to find that name elsewhere in the text)
  var EMAIL_NAME_RE = /(?<![\w.+-])([A-Za-z]{2,})[._]([A-Za-z]{2,})(?:[._]([A-Za-z]{2,}))?@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
  var EMAIL_STOP = { no: 1, noreply: 1, reply: 1, do: 1, not: 1, info: 1, admin: 1, support: 1, help: 1, team: 1, it: 1,
    service: 1, desk: 1, sales: 1, mail: 1, email: 1, contact: 1, system: 1, test: 1, dev: 1, ops: 1, hr: 1, office: 1 };
  function cap(w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }
  function emailNames(text) {
    var out = [];
    if (typeof text !== 'string' || text.indexOf('@') < 0) { return out; }
    EMAIL_NAME_RE.lastIndex = 0;
    var m;
    while ((m = EMAIL_NAME_RE.exec(text))) {
      var parts = [m[1], m[2], m[3]].filter(Boolean);
      if (parts.some(function (p) { return EMAIL_STOP[p.toLowerCase()] || NAME_STOP[p.toLowerCase()]; })) { continue; }
      out.push(parts.map(cap).join(' '));
    }
    return out;
  }
  function multiWord(v) { return /\S\s+\S/.test(v); }
  function nameKey(v) { return String(v).toLowerCase().replace(/\s+/g, ' ').trim(); }
  /** Distinct multi-word names (case-insensitive), longest first. */
  function uniqueNames(list) {
    var seen = Object.create(null), out = [];
    (list || []).forEach(function (n) {
      if (typeof n !== 'string' || !multiWord(n)) { return; }
      var k = nameKey(n);
      if (!seen[k]) { seen[k] = true; out.push(n.trim()); }
    });
    return out.sort(function (a, b) { return b.length - a.length; });
  }
  function nameRegex(name) {
    var words = name.trim().split(/\s+/).map(function (w) { return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); });
    return new RegExp('(?<![\\p{L}\\p{N}_])' + words.join('[ \\t]+') + '(?![\\p{L}\\p{N}_])', 'giu');
  }

  /**
   * Detectors: one switch each. Fields: id, category, label (used in summaries), example (Options), on
   * (default inside an enabled category), type (→ placeholder [REDACTED_<type>]; one detector may use more
   * than one type), rules [{re (global), group?, check?(m)}]. Order matters: at the same start position the
   * earlier rule wins.
   */
  var DETECTORS = [
    // ── secrets ──
    { id: 'private_key', category: 'secrets', label: 'private key', type: 'PRIVATE_KEY', on: true,
      example: 'a PEM private key block (BEGIN … PRIVATE KEY)',
      rules: [{ re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g }] },
    { id: 'aws_key', category: 'secrets', label: 'AWS access key', type: 'AWS_KEY', on: true,
      example: 'AKIA… / aws_secret_access_key=…',
      rules: [
        { re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
        { group: 3, re: /\b(aws_secret_access_key|aws_secret_key|secret_access_key|aws_secret)\b["']?\s*(?:[:=]|=>)\s*(["']?)([A-Za-z0-9\/+]{40})\2(?![A-Za-z0-9\/+])/gi }
      ] },
    { id: 'gcp_key', category: 'secrets', label: 'Google API key', type: 'API_KEY', on: true,
      example: 'AIza… / "private_key_id": "…"',
      rules: [
        { re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
        { group: 1, type: 'GCP_KEY', re: /"private_key_id"\s*:\s*"([0-9a-f]{40})"/g }
      ] },
    { id: 'azure_key', category: 'secrets', label: 'Azure key', type: 'AZURE_KEY', on: true,
      example: 'AccountKey=…== / SharedAccessKey=… / sig=…',
      rules: [
        { group: 1, re: /\bAccountKey=([A-Za-z0-9+\/]{86}==)/g },
        { group: 1, re: /\bSharedAccessKey=([A-Za-z0-9+\/]{40,}={0,2})/g },
        { group: 1, re: /[?&]sig=([A-Za-z0-9%+\/]{40,}={0,2})/g }
      ] },
    { id: 'github_token', category: 'secrets', label: 'GitHub token', type: 'GITHUB_TOKEN', on: true,
      example: 'ghp_… / github_pat_…',
      rules: [{ re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/g }] },
    { id: 'api_key', category: 'secrets', label: 'API key', type: 'API_KEY', on: true,
      example: 'sk-…, sk_live_…, SG.…, glpat-…, npm_…, hf_…',
      rules: [
        { re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g },
        { re: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{20,}\b/g },
        { re: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
        { re: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
        { re: /\bnpm_[A-Za-z0-9]{36}\b/g },
        { re: /\bhf_[A-Za-z0-9]{34,}\b/g },
        { re: /\bshp(?:at|ss|ca|pa)_[a-fA-F0-9]{32}\b/g },
        { re: /\bATATT3[A-Za-z0-9_=-]{50,}/g },
        { re: /\bSK[0-9a-f]{32}\b/g }
      ] },
    { id: 'slack_token', category: 'secrets', label: 'Slack token', type: 'SLACK_TOKEN', on: true,
      example: 'xoxb-…',
      rules: [{ re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g }] },
    { id: 'jwt', category: 'secrets', label: 'JWT token', type: 'JWT', on: true,
      example: 'eyJhbGciOi….eyJzdWIi….sig',
      rules: [{ re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g }] },
    { id: 'oauth_token', category: 'secrets', label: 'authorization token', type: 'AUTH_HEADER', on: true,
      example: 'Authorization: Bearer … / ya29.…',
      rules: [
        { group: 2, re: /\b(Bearer|Basic)\s+([A-Za-z0-9._~+\/-]{16,}=*)/g },
        { type: 'OAUTH_TOKEN', re: /\bya29\.[A-Za-z0-9_-]{20,}/g }
      ] },
    { id: 'url_password', category: 'secrets', label: 'password in a URL', type: 'URL_PASSWORD', on: true,
      example: 'https://user:pass@host/',
      rules: [{ group: 1, re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@\/]+:([^\s@\/]+)@/gi }] },
    { id: 'sn_token', category: 'secrets', label: 'ServiceNow session token', type: 'SN_TOKEN', on: true,
      example: 'X-UserToken: … / g_ck = "…" / glide_session_store=…',
      rules: [{ group: 3,
        re: /\b(g_ck|sysparm_ck|X-UserToken|glide_session_store|glide_user_route|JSESSIONID)\b["']?\s*(?:[:=]|=>)\s*(["']?)([A-Za-z0-9._-]{20,})\2/gi,
        check: function (m) { return !looksLikeCode(m[3], !!m[2]) && hasDigit(m[3]); } }] },
    { id: 'password', category: 'secrets', label: 'password or secret', type: 'PASSWORD', on: true,
      example: 'password=…, Password=…; (connection strings), api_key: …',
      rules: [{ group: 3,
        re: /\b(pass(?:word|wd)?|pwd|secret|client[_-]?secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|refresh[_-]?token|token|private[_-]?key)\b["']?\s*(?:[:=]|=>)\s*(["']?)([^\s"',;]{4,})\2/gi,
        check: function (m) { return !looksLikeCode(m[3], !!m[2]); } }] },

    // ── personal data ──
    { id: 'email', category: 'personal', label: 'email address', type: 'EMAIL', on: true,
      example: 'jane.doe@example.com',
      rules: [{ re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g }] },
    { id: 'card', category: 'personal', label: 'card number', type: 'CARD', on: true,
      example: '4111 1111 1111 1111 (Luhn-checked)',
      rules: [{ re: new RegExp(NOT_GUID_BEFORE + '\\b\\d(?:[ -]?\\d){12,18}\\b' + NOT_GUID_AFTER, 'g'),
        check: function (m) {
          var d = m[0].replace(/\D/g, '');
          if (d.length < 13 || d.length > 19 || !luhn(d)) return false;
          var parts = m[0].split(/[ -]/);
          if (parts.length === 1) return true;
          var lens = parts.map(function (p) { return p.length; }).join(',');
          return /^4(?:,4)+(?:,\d{1,4})?$/.test(lens) || lens === '4,6,5' || lens === '4,6,4';
        } }] },
    { id: 'iban', category: 'personal', label: 'IBAN', type: 'IBAN', on: true,
      example: 'DE89 3704 0044 0532 0130 00 (mod-97-checked)',
      rules: [{ re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g,
        check: function (m) { return ibanValid(m[0]); } }] },
    { id: 'eu_vat', category: 'personal', label: 'VAT ID', type: 'VAT_ID', on: true,
      example: 'DE123456789, ATU12345678, NL123456789B01',
      rules: [{ re: /\b(?:DE\d{9}|ATU\d{8}|BE[01]\d{9}|NL\d{9}B\d{2}|FR[0-9A-HJ-NP-Z]{2}\d{9}|IT\d{11}|ES[A-Z0-9]\d{7}[A-Z0-9]|PL\d{10}|SE\d{10}01|DK\d{8}|FI\d{8}|IE\d{7}[A-W][A-I]?|LU\d{8}|PT\d{9}|CZ\d{8,10}|EL\d{9}|CHE-?\d{3}\.?\d{3}\.?\d{3}(?: ?(?:MWST|TVA|IVA))?)\b/g }] },
    { id: 'aadhaar', category: 'personal', label: 'Aadhaar number', type: 'AADHAAR', on: true,
      example: '2345 6789 0124 (Verhoeff-checked)',
      rules: [
        { re: new RegExp(NOT_GUID_BEFORE + '\\b[2-9]\\d{3}([ -])\\d{4}\\1\\d{4}\\b' + NOT_GUID_AFTER + '(?![ -]\\d)', 'g'),
          check: function (m) { return verhoeff(m[0].replace(/\D/g, '')); } },
        { group: 1, re: /\b(?:[Aa]adh?aa?r|AADH?AA?R|UIDAI?)\b[^\d\n]{0,20}\b([2-9]\d{11})\b/g,
          check: function (m) { return verhoeff(m[1]); } }
      ] },
    { id: 'us_ssn', category: 'personal', label: 'US Social Security number', type: 'SSN', on: true,
      example: '123-45-6789',
      rules: [
        { re: /(?<![\w-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\w-])/g },
        { group: 1, re: /\b(?:[Ss][Ss][Nn]|[Ss]ocial [Ss]ecurity(?: [Nn](?:o\.?|umber))?)\b[^\d\n]{0,12}\b((?!000|666|9\d\d)\d{3}(?!00)\d{2}(?!0000)\d{4})\b/g }
      ] },
    { id: 'uk_nino', category: 'personal', label: 'UK National Insurance number', type: 'NINO', on: true,
      example: 'AB 12 34 56 C',
      rules: [{ re: /\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/g,
        check: function (m) { var s = m[0].replace(/ /g, ''); return s.length === 9 && (/ /.test(m[0]) ? m[0].split(' ').length === 5 : true); } }] },
    // off by default (keyword-anchored + check digit; turn on in Options → Leak Guard)
    { id: 'nhs_number', category: 'personal', label: 'UK NHS number', type: 'NHS_NUMBER', on: false,
      example: 'NHS no: 943 476 5919 (only after "NHS", mod-11-checked)',
      rules: [{ group: 1, re: /\bN\.?H\.?S\.?(?:[ -]?(?:no|number|nr|num)\.?)?[^\d\n]{0,12}(\d{3}[ -]?\d{3}[ -]?\d{4})(?![\d-])/gi,
        check: function (m) { return nhsValid(m[1]); } }] },
    { id: 'ca_sin', category: 'personal', label: 'Canadian Social Insurance number', type: 'SIN', on: false,
      example: 'SIN: 130 692 544 (only after SIN / social insurance, Luhn-checked)',
      rules: [{ group: 1, re: new RegExp('(?:\\bSIN|\\bS\\.I\\.N\\.|\\b' + ci('social insurance') + '(?: ' + ci('number') + '| ' + ci('no') + '\\.?)?|\\bNAS|' +
          ci('assurance sociale') + ')(?![A-Za-z])[^\\d\\n]{0,15}(\\d{3}[ -]?\\d{3}[ -]?\\d{3})(?![\\d-])', 'g'),
        check: function (m) { return sinValid(m[1]); } }] },
    { id: 'fr_insee', category: 'personal', label: 'French social security number (INSEE / NIR)', type: 'INSEE', on: false,
      example: '1 85 05 78 006 084 91 (key-checked; spaced, or after INSEE / NIR / sécurité sociale)',
      rules: [
        { group: 1, re: new RegExp('(?:\\bINSEE|\\bNIR|' + ci('s') + '[ée]' + ci('curit') + '[ée] ' + ci('sociale') + '|\\b' + ci('social security') +
            ')(?![A-Za-z])[^\\d\\n]{0,20}([12] ?\\d{2} ?\\d{2} ?(?:\\d{2}|2[AB]) ?\\d{3} ?\\d{3} ?\\d{2})(?![\\dA-Za-z])', 'g'),
          check: function (m) { return inseeValid(m[1]); } },
        { re: /(?<![\w])[12] \d{2} \d{2} (?:\d{2}|2[AB]) \d{3} \d{3} \d{2}(?![\w])/g,
          check: function (m) { return inseeValid(m[0]); } }
      ] },
    { id: 'india_pan', category: 'personal', label: 'Indian PAN', type: 'PAN', on: true,
      example: 'ABCPE1234F',
      rules: [{ re: /\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b/g }] },
    { id: 'de_tax_id', category: 'personal', label: 'German tax ID', type: 'TAX_ID', on: true,
      example: 'Steuer-ID: 12 345 678 9xx (check digit)',
      rules: [{ group: 1,
        re: /\b(?:[Ss]teuer-?(?:ID|[Ii][Dd]|[Ii]dentifikationsnummer|nummer)|IdNr\.?|[Tt]ax ?(?:ID|[Ii]d)|TIN)\b[^\d\n]{0,15}\b([1-9]\d(?:[ \/]?\d){9})\b/g,
        check: function (m) { return steuerIdValid(m[1]); } }] },
    { id: 'de_id_card', category: 'personal', label: 'ID card number', type: 'ID_CARD', on: true,
      example: 'Personalausweis: T22000129 (ICAO check digit)',
      rules: [{ group: 1,
        re: /\b(?:[Pp]ersonalausweis(?:nummer)?|[Aa]usweis-?(?:[Nn]r\.?|[Nn]ummer)|ID[ -]?[Cc]ard(?: [Nn](?:o\.?|umber))?)\b[^\w\n]{0,6}(?:[Nn]r\.?|[Nn]o\.?|[Nn]umber|[Nn]ummer)?[^\w\n]{0,4}([CFGHJKLMNPRTVWXYZ][CFGHJKLMNPRTVWXYZ0-9]{8}\d?)\b/g,
        check: function (m) {
          var v = m[1];
          if (!hasDigit(v)) return false;
          return v.length === 9 || icaoDigit(v.slice(0, 9)) === v.charCodeAt(9) - 48;
        } }] },
    { id: 'passport', category: 'personal', label: 'passport number', type: 'PASSPORT', on: true,
      example: 'Passport no: X1234567 (only next to the word passport)',
      rules: [{ group: 1,
        re: /\b(?:passport|reisepass|passeport|pasaporte)(?:[ -]?(?:no\.?|nr\.?|number|nummer|num[eé]ro|#))?\s*(?:is\s+)?[:#=]?\s*([A-Z0-9]{6,9})\b/gi,
        check: function (m) { return hasDigit(m[1]) && digitCount(m[1]) >= 4; } }] },
    { id: 'dob', category: 'personal', label: 'date of birth', type: 'DOB', on: true,
      example: 'DOB: 12.03.1985 / born on 1985-03-12 / Geburtsdatum …',
      rules: [{ group: 1,
        re: new RegExp('\\b(?:DOB|D\\.O\\.B\\.?|' + ci('date of birth') + '|' + ci('birth') + ' ?' + ci('date') + '|' + ci('birthday') + '|' + ci('born') + '(?: ' + ci('on') + ')?|' +
          ci('Geburtsdatum') + '|' + ci('Geburtstag') + '|geb\\.|' + ci('geboren') + '(?: am)?)\\s*[:=]?\\s*' + DATE, 'g') }] },
    { id: 'phone', category: 'personal', label: 'phone number', type: 'PHONE', on: true,
      example: '+49 151 12345678, (555) 123-4567',
      rules: [
        { group: 1, re: /(?:^|[^\w+])(\+\d{1,3}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d{1,4}(?:[ .-]?\d{2,8}){1,4})(?![\w])/g,
          check: function (m) { var n = digitCount(m[1]); return n >= 8 && n <= 15; } },
        // Not part of a longer digit run (IBAN / card blocks like "0044 0532 0130")
        { group: 1, re: /(?<![\w+.\/-]|\d )(\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}|0\d{2,4}[ \/-]\d{4,9})(?![\w.\/-]| \d)/g,
          check: function (m) { var n = digitCount(m[1]); return n >= 9 && n <= 13; } }
      ] },
    { id: 'address', category: 'personal', label: 'street address', type: 'ADDRESS', on: true,
      example: '221B Baker Street, Hauptstraße 5',
      rules: [
        { re: /\b(\d{1,5})[A-Za-z]?,? (?:[A-Z][a-z]+ ){1,3}(Street|Road|Avenue|Boulevard|Lane|Drive|Court|Terrace|Crescent|Square|Place|Way|St\.|Rd\.|Ave\.|Blvd\.)(?![\w])/g,
          check: addressCheck },
        { re: /(?<![\wÄÖÜäöüß])[A-ZÄÖÜ][a-zäöüß-]+(?:straße|strasse|str\.|weg|gasse|allee|platz) \d{1,4} ?[a-z]?(?![\wÄÖÜäöüß.,]?\d)(?![\wÄÖÜäöüß])/g },
        { re: /(?<![\wÄÖÜäöüß])[A-ZÄÖÜ][a-zäöüß]+ (?:Straße|Strasse|Str\.|Weg|Gasse|Allee|Platz|Ring|Damm) \d{1,4} ?[a-z]?(?![\wÄÖÜäöüß])/g }
      ] },
    { id: 'person_name', category: 'personal', label: 'person name', type: 'NAME', on: false, rec: true,
      example: 'Caller: Jane Doe, opened by Fred Luddy, Hi Beth, Mr Smith (after a label, greeting, sign-off or title)',
      rules: NAME_RULES.concat([
        { group: 1, re: /\b(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Herr|Frau)\.? ([A-ZÄÖÜ][a-zäöüß'’-]+(?: [A-ZÄÖÜ][a-zäöüß'’-]+)?)/g }
      ]) },
    { id: 'employee_id', category: 'personal', label: 'employee ID', type: 'EMPLOYEE_ID', on: false, rec: true,
      example: 'Employee ID: E12345 (only after the keyword)',
      rules: [{ group: 1,
        re: /\b(?:employee|emp|staff|personnel|personal|mitarbeiter)[ _-]?(?:id|no|number|nr|num|#|nummer)\b\.?\s*[:=#]?\s*([A-Z0-9][A-Z0-9-]{2,14})\b/gi,
        check: function (m) { return hasDigit(m[1]); } }] },
    { id: 'health', category: 'personal', label: 'health information', type: 'HEALTH', on: false,
      example: 'diagnosed with …, sick leave, Krankmeldung',
      rules: [
        { re: /\b(?:diagnos(?:is|ed|es)|cancer|tumou?r|diabet(?:es|ic)|pregnan(?:t|cy)|depression|anxiety disorder|chemotherapy|medical condition|disabilit(?:y|ies)|sick (?:leave|note)|illness|Krankmeldung|Krankschreibung|Arbeitsunfähigkeit|arbeitsunfähig|Diagnose|Schwangerschaft|schwanger|Behinderung|Krankheit)(?![\wäöüß])/gi },
        { re: /\b(?:HIV|AIDS)\b/g }
      ] },

    // ── network ──
    { id: 'ip', category: 'network', label: 'IP address', type: 'IP', on: true, rec: true,
      example: '10.0.0.12, fe80::1ff:fe23:4567:890a',
      rules: [
        { re: /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?!\.?\d)/g,
          check: function (m) {
            if (m[0] === '127.0.0.1' || m[0] === '0.0.0.0') return false;
            var before = m.input.slice(Math.max(0, m.index - 14), m.index);
            return !/(?:version|\bver\.?|\bv|release|build|rev(?:ision)?)\s*[:=]?\s*$/i.test(before);
          } },
        { group: 1, re: /(?<![\w:.])((?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4})(?![\w:])/g,
          check: function (m) { return ipv6Valid(m[1]); } }
      ] },
    { id: 'mac', category: 'network', label: 'MAC address', type: 'MAC', on: false, rec: true,
      example: '00:1A:2B:3C:4D:5E',
      rules: [{ group: 1, re: /(?<![\w:-])([0-9A-Fa-f]{2}([:-])(?:[0-9A-Fa-f]{2}\2){4}[0-9A-Fa-f]{2})(?![\w:-])/g,
        check: function (m) { return !/^(?:00[:-]){5}00$/.test(m[1]) && !/^(?:ff[:-]){5}ff$/i.test(m[1]); } }] },
    { id: 'internal_host', category: 'network', label: 'internal host name', type: 'HOST', on: false, rec: true,
      example: 'build01.corp, db.internal, nas.local',
      rules: [{ re: /\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:corp|local|internal|intra|intranet|lan|localdomain|home\.arpa)\b(?![.-]?[a-z0-9])/gi }] },
    { id: 'sn_instance', category: 'network', label: 'ServiceNow instance URL', type: 'SN_INSTANCE', on: false,
      example: 'acme.service-now.com',
      rules: [{ re: /\b(?:[a-z0-9-]+\.)+(?:service-now\.com|servicenow\.com|servicenowservices\.com)\b/gi,
        check: function (m) { return !PUBLIC_SN_HOSTS.test(m[0]); } }] }
  ];

  // English street addresses: strong street words count alone; weak ones (Drive, Court, Way …) need an
  // address keyword before or a postcode / "town, state" after. Years (1900-2099) always need the keyword.
  var ADDRESS_KEY_RE = /(?:address|addr\.?|lives at|located at|ship to|deliver(?:y)? to|anschrift|adresse|wohnhaft)\s*[:=]?\s*$/i;
  function addressCheck(m) {
    var before = m.input.slice(Math.max(0, m.index - 30), m.index);
    var keyword = ADDRESS_KEY_RE.test(before);
    if (/^(?:19|20)\d\d$/.test(m[1]) && !keyword) return false;
    if (/^(?:Street|Road|Avenue|Boulevard|St\.|Rd\.|Ave\.|Blvd\.)$/.test(m[2])) return true;
    // ', 62704' / ', SW1A 1AA' / ', Springfield, IL' 
    return keyword || /^,\s*(?:\d{4,5}\b|[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b|[A-Z][a-z]+, [A-Z]{2}\b)/.test(m.input.slice(m.index + m[0].length));
  }

  function ipv6Valid(s) {
    if (s === '::' || s === '::1') return false;
    var dbl = s.split('::');
    if (dbl.length > 2) return false;
    var groups = s.split(':').filter(function (g) { return g !== ''; });
    if (!groups.every(function (g) { return /^[0-9A-Fa-f]{1,4}$/.test(g); })) return false;
    if (dbl.length === 1) {
      if (groups.length !== 8 || /^:|:$/.test(s)) return false;
    } else if (groups.length > 7) {
      return false;
    }
    return groups.join('').length >= 4;
  }

  // Flattened rules: each knows its detector
  var RULES = [];
  DETECTORS.forEach(function (d) {
    d.placeholder = '[REDACTED_' + d.type + ']';
    d.rules.forEach(function (r) {
      RULES.push({ detector: d.id, category: d.category, label: d.label, type: r.type || d.type,
        re: r.re, group: r.group, check: r.check, pick: r.pick });
    });
  });

  var DETECTOR_DEFAULTS = {};
  DETECTORS.forEach(function (d) { DETECTOR_DEFAULTS[d.id] = d.on; });

  var MODES = ['off', 'warn', 'redact', 'pseudonymize'];
  var DEFAULTS = { mode: 'warn', categories: { secrets: true, personal: true, network: false },
    detectors: Object.assign({}, DETECTOR_DEFAULTS) };

  /** Detector ids of the recommended set for the masking modes (redact / pseudonymize). */
  var RECOMMENDED = DETECTORS.filter(function (d) { return d.rec; }).map(function (d) { return d.id; });

  /**
   * normalize(settings, opts) → {mode, pseudo, categories, detectors}. In the masking modes (redact / pseudonymize, or
   * opts.masking: a pseudonymise / redact choice in warn mode) a detector or category the settings don't name uses
   * the recommended set: names, employee IDs, IP / MAC addresses, internal hosts and the network category on.
   * Explicit choices (Options writes them, company policy too) always win.
   */
  function normalize(settings, opts) {
    var s = settings && typeof settings === 'object' ? settings : {};
    var cats = s.categories && typeof s.categories === 'object' ? s.categories : {};
    var dets = s.detectors && typeof s.detectors === 'object' ? s.detectors : {};
    var mode = MODES.indexOf(s.mode) >= 0 ? s.mode : DEFAULTS.mode;
    // ⏸ skipped for this browser session (opts.skip overrides the cached flag; opts.noSkip = the stored setting, for
    // Options, which must never save "off" because of a skip)
    var skipping = opts && opts.skip !== undefined ? !!opts.skip : skipOn;
    if (skipping && !(opts && opts.noSkip)) { mode = 'off'; }
    // 🏢 company policy floor (shared/managed-policy.js, where loaded): minLeakGuardMode
    var M = root.SNEManaged;
    if (M && M.current && M.current()) { mode = M.leakGuardMode(mode, M.current()); }
    var masking = changesOutgoing(mode) || !!(opts && opts.masking);
    var detectors = {};
    DETECTORS.forEach(function (d) {
      detectors[d.id] = dets[d.id] !== undefined ? !!dets[d.id] : (masking && d.rec ? true : d.on);
    });
    var netDefault = masking ? true : DEFAULTS.categories.network;
    var ps = s.pseudo && typeof s.pseudo === 'object' ? s.pseudo : {};
    return {
      mode: mode,
      // 🎭 pseudonymise mode extras: also swap sys_ids / record numbers for format-keeping fakes (default off)
      pseudo: { sysIds: !!ps.sysIds, numbers: !!ps.numbers },
      categories: {
        secrets: cats.secrets !== undefined ? !!cats.secrets : DEFAULTS.categories.secrets,
        personal: cats.personal !== undefined ? !!cats.personal : DEFAULTS.categories.personal,
        network: cats.network !== undefined ? !!cats.network : netDefault
      },
      detectors: detectors
    };
  }

  function isEnabled(cfg, detectorId) {
    var d = null;
    for (var i = 0; i < DETECTORS.length; i++) if (DETECTORS[i].id === detectorId) d = DETECTORS[i];
    return !!(d && cfg.categories[d.category] && cfg.detectors[d.id]);
  }

  /**
   * Returns findings sorted by position, without overlaps:
   * [{ type, label, category, detector, start, end, value }]
   */
  function scan(text, settings, opts) {
    if (!text || typeof text !== 'string') return [];
    var cfg = normalize(settings, opts);
    var found = [];
    RULES.forEach(function (rule, order) {
      if (!cfg.categories[rule.category] || !cfg.detectors[rule.detector]) return;
      rule.re.lastIndex = 0;
      var m;
      while ((m = rule.re.exec(text))) {
        if (m[0] === '') { rule.re.lastIndex++; continue; }
        if (rule.check && !rule.check(m)) continue;
        var g = rule.group;
        var value, start;
        if (rule.pick) {
          var pk = rule.pick(m);
          if (!pk) { continue; }
          value = pk.value; start = m.index + pk.offset;
        } else {
          value = g ? m[g] : m[0];
          if (!value) continue;
          // The secret part ends the match except for a closing quote / '@'
          start = g ? m.index + m[0].lastIndexOf(value) : m.index;
        }
        found.push({ type: rule.type, label: rule.label, category: rule.category, detector: rule.detector,
          start: start, end: start + value.length, value: value, _order: order });
      }
    });
    // A full name found once (or given by the other messages of the request, or read from first.last@ emails) is
    // also hidden wherever else it appears, case-insensitively.
    if (isEnabled(cfg, 'person_name')) {
      var names = uniqueNames(found.filter(function (f) { return f.detector === 'person_name' && multiWord(f.value); })
        .map(function (f) { return f.value; }).concat(emailNames(text), (opts && opts.names) || []));
      names.forEach(function (name, i) {
        var re = nameRegex(name);
        var nm;
        while ((nm = re.exec(text))) {
          found.push({ type: 'NAME', label: 'person name', category: 'personal', detector: 'person_name',
            start: nm.index, end: nm.index + nm[0].length, value: nm[0], _order: RULES.length + i });
        }
      });
    }
    // 🏢 optional instance patterns (opts.extra = fromInstancePatterns(...)): after the built-ins at the same start
    if (opts && opts.extra && cfg.categories.personal) {
      scanPatterns(text, opts.extra).forEach(function (f, i) { f._order = RULES.length + 1000 + i; found.push(f); });
    }
    // Same start: the earlier (more specific) rule wins, e.g. URL password over email
    found.sort(function (a, b) { return a.start - b.start || a._order - b._order; });
    var out = [];
    var lastEnd = -1;
    found.forEach(function (f) {
      if (f.start >= lastEnd) { delete f._order; out.push(f); lastEnd = f.end; }
    });
    // settings.keep: exact values the user chose to keep (Leak Guard dialog, "hide" unticked) are no findings, so
    // redact / pseudonymize (and their *Messages variants) leave them as they are. Without keep: unchanged.
    var keep = settings && Array.isArray(settings.keep) && settings.keep.length ? settings.keep.map(String) : null;
    if (keep) { return out.filter(function (f) { return keep.indexOf(f.value) < 0; }); }
    return out;
  }

  /**
   * Full names (2+ words) the name rules find in `texts` (a string or an array of strings) plus names read from
   * first.last@ e-mails → the list scan(…, {names}) hides everywhere else. [] when person names are off.
   */
  function collectNames(texts, settings, opts) {
    var cfg = normalize(settings, opts);
    if (!isEnabled(cfg, 'person_name')) { return []; }
    var list = [];
    (Array.isArray(texts) ? texts : [texts]).forEach(function (t) {
      if (typeof t !== 'string' || !t) { return; }
      NAME_RULES.forEach(function (rule) {
        rule.re.lastIndex = 0;
        var m;
        while ((m = rule.re.exec(t))) {
          if (m[0] === '') { rule.re.lastIndex++; continue; }
          var pk = rule.pick ? rule.pick(m) : null;
          if (pk && multiWord(pk.value)) { list.push(pk.value); }
        }
      });
      list = list.concat(emailNames(t));
    });
    var keep = settings && Array.isArray(settings.keep) ? settings.keep.map(String) : [];
    return uniqueNames(list).filter(function (n) { return keep.indexOf(n) < 0; });
  }

  // Text parts of chat / agent messages (string content, {type:'text'} parts)
  function messageTexts(messages) {
    var out = [];
    (messages || []).forEach(function (m) {
      if (!m || typeof m !== 'object') { return; }
      if (typeof m.content === 'string') { out.push(m.content); }
      else if (Array.isArray(m.content)) {
        m.content.forEach(function (p) { if (p && p.type === 'text' && typeof p.text === 'string') { out.push(p.text); } });
      }
    });
    return out;
  }

  function redact(text, settings, opts) {
    var findings = scan(text, settings, { masking: true, names: opts && opts.names, extra: opts && opts.extra });
    if (!findings.length) return { text: text, count: 0, findings: findings };
    var out = '';
    var pos = 0;
    findings.forEach(function (f) {
      out += text.slice(pos, f.start) + '[REDACTED_' + f.type + ']';
      pos = f.end;
    });
    out += text.slice(pos);
    return { text: out, count: findings.length, findings: findings };
  }

  // Redacts every text part of chat messages ({role, content: string | [{type:'text', text}]}).
  // Returns new message objects; the originals are left untouched.
  function redactMessages(messages, settings) {
    var total = 0;
    if (!Array.isArray(messages)) return { messages: messages, count: 0 };
    // names found in any message are hidden in every message of the request
    var nameOpts = { names: collectNames(messageTexts(messages), settings, { masking: true }) };
    var next = messages.map(function (m) {
      if (!m || typeof m !== 'object') return m;
      if (typeof m.content === 'string') {
        var r = redact(m.content, settings, nameOpts);
        if (!r.count) return m;
        total += r.count;
        return Object.assign({}, m, { content: r.text });
      }
      if (Array.isArray(m.content)) {
        var changed = false;
        var parts = m.content.map(function (p) {
          if (p && p.type === 'text' && typeof p.text === 'string') {
            var rp = redact(p.text, settings, nameOpts);
            if (rp.count) { total += rp.count; changed = true; return Object.assign({}, p, { text: rp.text }); }
          }
          return p;
        });
        return changed ? Object.assign({}, m, { content: parts }) : m;
      }
      return m;
    });
    return { messages: next, count: total };
  }

  // "API key ×2, email address" style summary (detector labels grouped)
  function summarize(findings) {
    var counts = {};
    var order = [];
    (findings || []).forEach(function (f) {
      if (!counts[f.label]) { counts[f.label] = 0; order.push(f.label); }
      counts[f.label]++;
    });
    return order.map(function (l) {
      return counts[l] > 1 ? l + ' ×' + counts[l] : l;
    }).join(', ');
  }

  // Masked preview for UI: keep the first/last 2 chars of longer values
  function mask(value) {
    var v = String(value || '');
    if (v.length <= 6) return new Array(v.length + 1).join('•');
    return v.slice(0, 2) + new Array(Math.min(v.length - 4, 12) + 1).join('•') + v.slice(-2);
  }

  /** Detector metadata for UIs (no regexes): [{id, category, label, example, on, placeholder}]. */
  function detectorList(category) {
    return DETECTORS.filter(function (d) { return !category || d.category === category; }).map(function (d) {
      return { id: d.id, category: d.category, label: d.label, example: d.example, on: d.on, rec: !!d.rec, placeholder: d.placeholder };
    });
  }

  /**
   * The recommended set for redact / pseudonymize on top of `settings`: the RECOMMENDED detectors and the
   * categories they need switched on, except categories listed in opts.lockedCategories (company policy).
   * → { settings (normalized), changed: [labels], skipped: [labels] }.
   */
  function applyRecommended(settings, opts) {
    var cfg = normalize(settings);
    var locked = (opts && opts.lockedCategories) || [];
    var changed = [], skipped = [];
    DETECTORS.forEach(function (d) {
      if (!d.rec) { return; }
      if (locked.indexOf(d.category) >= 0 && !cfg.categories[d.category]) { skipped.push(d.label); return; }
      if (!cfg.categories[d.category]) { cfg.categories[d.category] = true; changed.push(d.category + ' category'); }
      if (!cfg.detectors[d.id]) { cfg.detectors[d.id] = true; changed.push(d.label); }
    });
    return { settings: cfg, changed: changed, skipped: skipped };
  }

  // ── 🎭 Pseudonymise (reversible) ──────────────────────────────────────────────────────────────────────
  // One session = one request: every value found gets one token for the whole request ([EMAIL_1] …), the
  // session keeps token → value, and unmap() puts the real values back into the answer. Sessions live only
  // in memory; nothing about them is stored or sent.

  // Token label per finding type (names read better as PERSON; everything else keeps its placeholder type)
  var TOKEN_LABEL = { NAME: 'PERSON' };
  function tokenLabel(type) { return TOKEN_LABEL[type] || String(type || 'VALUE'); }
  var TOKEN_TYPES = {};
  DETECTORS.forEach(function (d) {
    TOKEN_TYPES[tokenLabel(d.type)] = true;
    d.rules.forEach(function (r) { if (r.type) { TOKEN_TYPES[tokenLabel(r.type)] = true; } });
  });
  TOKEN_TYPES.VALUE = true;
  TOKEN_TYPES.SENSITIVE = true; // 🏢 instance patterns
  var TOKEN_ALT = Object.keys(TOKEN_TYPES).sort(function (a, b) { return b.length - a.length; }).join('|');
  var TOKEN_RE_SRC = '\\[(?:' + TOKEN_ALT + ')_\\d+\\]';
  // Extras (only with pseudo.sysIds / pseudo.numbers): sys_ids and record numbers such as INC0010001
  var SYSID_RE = /(?<![0-9A-Za-z])[0-9a-f]{32}(?![0-9A-Za-z])/g;
  var NUMBER_RE = /(?<![0-9A-Za-z])([A-Z]{2,8})(\d{7,12})(?![0-9A-Za-z])/g;

  function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function pad(s, n, ch) { s = String(s); while (s.length < n) { s = (ch || '0') + s; } return s; }

  /** A new pseudonymise session for one request (settings as for scan; settings.pseudo picks the extras). */
  function createSession(settings) {
    // a session always masks: the recommended set applies to what the settings don't name (normalize opts.masking)
    var cfg = normalize(settings, { masking: true });
    if (settings && Array.isArray(settings.keep)) { cfg.keep = settings.keep.slice(); }
    return { cfg: cfg, byValue: Object.create(null), byToken: Object.create(null),
      counters: Object.create(null), reserved: Object.create(null), tokens: [], count: 0, _re: null, _reN: -1, names: [] };
  }
  // Names the session hides in every string of the request
  function addNames(session, list) {
    if (!session.names) { session.names = []; }
    session.names = uniqueNames(session.names.concat(list || []));
  }

  // Strings that already look like our tokens / fakes are never handed out, so a literal "[EMAIL_1]" in the
  // user's text can't be mistaken for a pseudonym when the answer comes back.
  function reserve(session, text) {
    if (typeof text !== 'string' || !text) { return; }
    var m, re = new RegExp(TOKEN_RE_SRC, 'g');
    while ((m = re.exec(text))) { session.reserved[m[0]] = true; }
    SYSID_RE.lastIndex = 0;
    while ((m = SYSID_RE.exec(text))) { session.reserved[m[0]] = true; }
    NUMBER_RE.lastIndex = 0;
    while ((m = NUMBER_RE.exec(text))) { session.reserved[m[0]] = true; }
  }

  function fakeFor(session, kind, value, label) {
    var n = (session.counters[label] || 0);
    var tok;
    do {
      n++;
      if (kind === 'sysid') { tok = '5ec0' + pad(n.toString(16), 28); }
      else if (kind === 'number') {
        var m = /^([A-Z]+)(\d+)$/.exec(value);
        tok = m[1] + '9' + pad(n, m[2].length - 1);
      } else { tok = '[' + label + '_' + n + ']'; }
    } while (session.reserved[tok] || session.byToken[tok] !== undefined);
    session.counters[label] = n;
    return tok;
  }

  function tokenFor(session, value, type, kind) {
    // the same person gets the same token however the name is written ("Abel Tuter", "ABEL TUTER")
    var key = type === 'NAME' && !kind ? 'NAME\u0000' + nameKey(value) : value;
    var have = session.byValue[key];
    if (have !== undefined) { return have; }
    var label = kind === 'sysid' ? '#SYSID' : kind === 'number' ? '#NUM:' + /^[A-Z]+/.exec(value)[0] : tokenLabel(type);
    var tok = fakeFor(session, kind || 'token', value, label);
    session.byValue[key] = tok;
    session.byToken[tok] = value;
    session.tokens.push({ token: tok, value: value, word: kind === 'sysid' || kind === 'number' });
    return tok;
  }

  /** Pseudonymises one string with the session → { text, count } (the same value always gets the same token). */
  function pseudonymize(text, session) {
    if (typeof text !== 'string' || !text) { return { text: text, count: 0 }; }
    reserve(session, text);
    var found = scan(text, session.cfg, { masking: true, names: session.names })
      .map(function (f) { return { start: f.start, end: f.end, value: f.value, type: f.type }; });
    // full names found here are hidden in the session's later strings too
    addNames(session, found.filter(function (f) { return f.type === 'NAME'; }).map(function (f) { return f.value; })
      .concat(emailNames(text)));
    var extra = [];
    var m;
    if (session.cfg.pseudo && session.cfg.pseudo.sysIds) {
      SYSID_RE.lastIndex = 0;
      while ((m = SYSID_RE.exec(text))) { if (!session.byToken[m[0]]) { extra.push({ start: m.index, end: m.index + 32, value: m[0], kind: 'sysid' }); } }
    }
    if (session.cfg.pseudo && session.cfg.pseudo.numbers) {
      NUMBER_RE.lastIndex = 0;
      while ((m = NUMBER_RE.exec(text))) { if (!session.byToken[m[0]]) { extra.push({ start: m.index, end: m.index + m[0].length, value: m[0], kind: 'number' }); } }
    }
    // Detector findings win where an extra overlaps them
    var all = found.concat(extra.filter(function (x) {
      return !found.some(function (f) { return x.start < f.end && f.start < x.end; });
    })).sort(function (a, b) { return a.start - b.start; });
    if (!all.length) { return { text: text, count: 0 }; }
    var out = '', pos = 0, n = 0;
    all.forEach(function (f) {
      if (f.start < pos) { return; }
      out += text.slice(pos, f.start) + tokenFor(session, f.value, f.type, f.kind);
      pos = f.end; n++;
    });
    out += text.slice(pos);
    session.count += n;
    return { text: out, count: n };
  }

  function deepStrings(v, fn, depth) {
    if ((depth || 0) > 40) { return v; }
    if (typeof v === 'string') { return fn(v); }
    if (Array.isArray(v)) { return v.map(function (x) { return deepStrings(x, fn, (depth || 0) + 1); }); }
    if (v && typeof v === 'object') {
      var o = {};
      Object.keys(v).forEach(function (k) { o[fn(k)] = deepStrings(v[k], fn, (depth || 0) + 1); });
      return o;
    }
    return v;
  }

  /**
   * Pseudonymises chat / agent messages ({role, content: string | [{type:'text', text}], toolCalls?: [{args}]})
   * → { messages (new objects), count }. Every string of the request is reserved first, then mapped in order,
   * so the numbering is stable when a conversation only grows at the end. Provider `raw` blocks stay as they are.
   */
  function pseudonymizeMessages(messages, session) {
    if (!Array.isArray(messages)) { return { messages: messages, count: 0 }; }
    deepStrings(messages, function (s) { reserve(session, s); return s; });
    // names found in any message are hidden in every message (first collected over all text parts)
    addNames(session, collectNames(messageTexts(messages), session.cfg, { masking: true }));
    var before = session.count;
    var map = function (s) { return pseudonymize(s, session).text; };
    var next = messages.map(function (m) {
      if (!m || typeof m !== 'object') { return m; }
      var o = Object.assign({}, m);
      if (typeof m.content === 'string') { o.content = map(m.content); }
      else if (Array.isArray(m.content)) {
        o.content = m.content.map(function (p) {
          return p && p.type === 'text' && typeof p.text === 'string' ? Object.assign({}, p, { text: map(p.text) }) : p;
        });
      }
      if (Array.isArray(m.toolCalls)) {
        o.toolCalls = m.toolCalls.map(function (c) { return c && typeof c === 'object' ? Object.assign({}, c, { args: deepStrings(c.args, map) }) : c; });
      }
      return o;
    });
    return { messages: next, count: session.count - before };
  }

  function tokenRegex(session) {
    if (session._re && session._reN === session.tokens.length) { return session._re; }
    var list = session.tokens.slice().sort(function (a, b) { return b.token.length - a.token.length; });
    session._re = list.length ? new RegExp(list.map(function (t) {
      return t.word ? '(?<![0-9A-Za-z])' + escRe(t.token) + '(?![0-9A-Za-z])' : escRe(t.token);
    }).join('|'), 'g') : null;
    session._reN = session.tokens.length;
    return session._re;
  }

  function replaceTokens(s, session, json) {
    var re = tokenRegex(session);
    if (!re || !s) { return s; }
    re.lastIndex = 0;
    return s.replace(re, function (t) {
      var v = session.byToken[t];
      if (v === undefined) { return t; }
      return json ? JSON.stringify(v).slice(1, -1) : v;
    });
  }

  function parsesAsJson(s) { try { JSON.parse(s); return true; } catch (e) { return false; } }

  // Ranges of `text` that are JSON (the whole answer, ``` fenced JSON blocks, or the outermost {…} / […])
  function jsonRanges(text) {
    var t = text.trim();
    if ((t[0] === '{' || t[0] === '[') && parsesAsJson(t)) { return [[0, text.length]]; }
    var out = [], m, fence = /```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```/g;
    while ((m = fence.exec(text))) {
      var body = m[1], at = m.index + m[0].indexOf(body);
      if (/^\s*[{[]/.test(body) && parsesAsJson(body)) { out.push([at, at + body.length]); }
    }
    if (out.length) { return out; }
    var a = text.search(/[{[]/), b = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
    if (a >= 0 && b > a && parsesAsJson(text.slice(a, b + 1))) { out.push([a, b + 1]); }
    return out;
  }

  /**
   * Puts the real values back. opts.json: 'auto' (default: inside JSON parts of the answer values are
   * JSON-escaped, so quotes / backslashes / newlines in a value keep the JSON valid), true (all JSON) or false.
   * Tokens the session doesn't know stay as they are (hasPlaceholder() finds them).
   */
  function unmap(text, session, opts) {
    if (typeof text !== 'string' || !text || !session || !session.tokens.length) { return text; }
    var json = opts && opts.json !== undefined ? opts.json : 'auto';
    if (json === true || json === false) { return replaceTokens(text, session, json); }
    var ranges = jsonRanges(text);
    if (!ranges.length) { return replaceTokens(text, session, false); }
    var out = '', pos = 0;
    ranges.forEach(function (r) {
      out += replaceTokens(text.slice(pos, r[0]), session, false) + replaceTokens(text.slice(r[0], r[1]), session, true);
      pos = r[1];
    });
    return out + replaceTokens(text.slice(pos), session, false);
  }

  /** unmap for parsed values (tool-call arguments …): every string (and key) of an object / array. */
  function unmapDeep(value, session) {
    if (!session || !session.tokens.length) { return value; }
    return deepStrings(value, function (s) { return replaceTokens(s, session, false); });
  }

  /**
   * Streamed answers: push(chunk) → the text that is safe to show now (real values back in), flush() → the rest.
   * A token cut between two chunks ("[EMA" + "IL_1]") is held back until it is complete.
   */
  function createUnmapStream(session) {
    var buf = '', prev = '';
    function safeCut(s) {
      if (!session || !session.tokens.length) { return s.length; }
      var hold = 0;
      session.tokens.forEach(function (t) {
        var max = Math.min(t.token.length, s.length);
        for (var k = max; k >= 1; k--) {
          if (s.slice(s.length - k) === t.token.slice(0, k)) {
            if (k < t.token.length || t.word) { hold = Math.max(hold, k); }
            break;
          }
        }
      });
      var cut = s.length - hold;
      // never cut through a complete token
      var re = tokenRegex(session), m;
      re.lastIndex = 0;
      while ((m = re.exec(prev + s))) {
        var a = m.index - prev.length, b = a + m[0].length;
        if (a < cut && cut < b) { cut = Math.max(0, a); }
      }
      return cut;
    }
    function emit(part) {
      if (!part) { return ''; }
      var ctx = prev;
      var done = replaceTokens(ctx + part, session, false).slice(replaceTokens(ctx, session, false).length);
      prev = part.slice(-1);
      return done;
    }
    return {
      push: function (chunk) {
        if (typeof chunk !== 'string' || !chunk) { return ''; }
        buf += chunk;
        var cut = safeCut(buf);
        var part = buf.slice(0, cut);
        buf = buf.slice(cut);
        return emit(part);
      },
      flush: function () { var part = buf; buf = ''; return emit(part); },
      pending: function () { return buf; }
    };
  }

  // ── 🏢 Instance patterns (Data Discovery / Data Privacy) as an optional detector source ─────────────────────────
  // rows of dp_data_pattern / sn_data_discovery_data_pattern (name, type local|model, expression, keyword, keyword_proximity)
  // → compiled patterns. Java regex syntax is converted where it is safe ((?i) / (?s) / (?m) at the start, \A, \Z, \z, \h,
  // possessive quantifiers), patterns that can't be made safe are skipped with the reason. keyword_proximity is taken as
  // characters on either side of the match (Data Discovery's unit is not verified). Pure: nothing is read or stored here.
  var MAX_PATTERN = 1000;
  var DEFAULT_PROXIMITY = 50;
  var MODEL_MAP = { PERSON: 'person_name', NAME: 'person_name', ADDRESS: 'address', LOCATION: 'address', STREET_ADDRESS: 'address',
    EMAIL_ADDRESS: 'email', PHONE_NUMBER: 'phone', CREDIT_CARD: 'card', IP_ADDRESS: 'ip', IBAN_CODE: 'iban', US_SSN: 'us_ssn' };
  function rv(x) { return x && typeof x === 'object' ? String(x.value != null ? x.value : x.display_value != null ? x.display_value : '') : (x == null ? '' : String(x)); }
  function rd(x) { return x && typeof x === 'object' ? String(x.display_value != null && x.display_value !== '' ? x.display_value : rv(x)) : rv(x); }
  /**
   * ReDoS guard for instance regexes: ≤ 1000 chars, nesting ≤ 8, no backreferences, no unbounded quantifier (* + {n,}) on a
   * group that itself holds an unbounded quantifier or an alternation ((a+)+, (a|b)*). → '' (ok) | the reason.
   */
  function unsafeRegex(src) {
    if (src.length > MAX_PATTERN) { return 'longer than ' + MAX_PATTERN + ' characters'; }
    if (/\\[1-9]|\\k</.test(src)) { return 'backreferences are not allowed'; }
    var stack = [], inClass = false, depth = 0;
    for (var i = 0; i < src.length; i++) {
      var c = src.charAt(i);
      if (c === '\\') { i++; continue; }
      if (inClass) { if (c === ']') { inClass = false; } continue; }
      if (c === '[') { inClass = true; continue; }
      if (c === '(') { stack.push({ unb: false, alt: false }); depth = Math.max(depth, stack.length); if (depth > 8) { return 'groups nested deeper than 8'; } continue; }
      if (c === '|') { if (stack.length) { stack[stack.length - 1].alt = true; } continue; }
      var unbounded = c === '*' || c === '+' || (c === '{' && /^\{\d+,\}/.test(src.slice(i)));
      if (c === ')') {
        var g = stack.pop() || { unb: false, alt: false };
        var nx = src.slice(i + 1), outerUnb = /^[*+]/.test(nx) || /^\{\d+,\}/.test(nx);
        if (outerUnb && (g.unb || g.alt)) { return 'nested or alternated unbounded quantifiers ((a+)+, (a|b)*)'; }
        if (stack.length && (g.unb || outerUnb)) { stack[stack.length - 1].unb = true; }
        continue;
      }
      if (unbounded && stack.length) { stack[stack.length - 1].unb = true; }
    }
    return '';
  }
  /** Java regex → {src, flags} or {error}. */
  function javaRegex(expr) {
    var src = String(expr || ''), flags = '';
    var lead = /^\(\?([imsux]+)\)/.exec(src);
    if (lead) {
      if (/[xu]/.test(lead[1])) { return { error: 'uses the (?x) / (?u) Java flags' }; }
      flags = lead[1].replace(/[^ims]/g, '');
      src = src.slice(lead[0].length);
    }
    if (/\(\?[a-z-]+[):]/i.test(src)) { return { error: 'uses inline flags inside the pattern' }; }
    if (/\(\?>/.test(src)) { return { error: 'uses an atomic group (?>…) (Java only)' }; }
    src = src.replace(/\\A/g, '^').replace(/\\[Zz]/g, '$').replace(/\\h/g, '[ \\t]').replace(/([*+?}])\+/g, '$1');
    if (/\\p\{|\\P\{/.test(src)) { flags += 'u'; }
    return { src: src, flags: flags };
  }
  /**
   * rows → { patterns: [{id, name, kind: 'local', re, flags, source, keywords, proximity}], model: [{id, name, entity, mapTo}],
   *          skipped: [{id, name, reason}], notes: [] }. Never throws.
   */
  function fromInstancePatterns(rows) {
    var out = { patterns: [], model: [], skipped: [], notes: [] }, seen = {};
    (Array.isArray(rows) ? rows : []).forEach(function (r, i) {
      if (!r || typeof r !== 'object') { return; }
      var id = rv(r.sys_id) || 'P' + (i + 1), name = rd(r.name) || id, type = rv(r.type).toLowerCase(), expr = rv(r.expression).trim();
      if (seen[id]) { return; }
      seen[id] = true;
      var kws = rv(r.keyword).split(',').map(function (k) { return k.trim().toLowerCase(); }).filter(Boolean);
      var prox = parseInt(rv(r.keyword_proximity), 10);
      if (type === 'model') {
        var ent = expr.toUpperCase();
        out.model.push({ id: id, name: name, entity: ent, mapTo: MODEL_MAP[ent] || '' });
        return;
      }
      if (!expr) { out.skipped.push({ id: id, name: name, reason: 'no expression' }); return; }
      var j = javaRegex(expr);
      if (j.error) { out.skipped.push({ id: id, name: name, reason: j.error }); return; }
      var why = unsafeRegex(j.src);
      if (why) { out.skipped.push({ id: id, name: name, reason: why }); return; }
      var re;
      try { re = new RegExp(j.src, j.flags + 'g'); } catch (e) { out.skipped.push({ id: id, name: name, reason: 'not a JavaScript regex: ' + (e && e.message || e) }); return; }
      if (re.test('')) { out.skipped.push({ id: id, name: name, reason: 'matches an empty text' }); return; }
      re.lastIndex = 0;
      if (kws.length && !(prox > 0)) { prox = DEFAULT_PROXIMITY; out.notes.push(name + ': keywords without a proximity — ' + DEFAULT_PROXIMITY + ' characters used.'); }
      out.patterns.push({ id: id, name: name, kind: 'local', re: re, flags: j.flags, source: expr, keywords: kws, proximity: kws.length ? prox : 0 });
    });
    return out;
  }
  /** Is one of the keywords within `prox` characters before or after [start, end)? */
  function nearKeyword(text, start, end, kws, prox) {
    if (!kws || !kws.length) { return true; }
    var win = text.slice(Math.max(0, start - prox), Math.min(text.length, end + prox)).toLowerCase();
    return kws.some(function (k) { return win.indexOf(k) >= 0; });
  }
  /** Matches of compiled instance patterns (fromInstancePatterns(...) or its .patterns) → findings (detector 'instance:<id>'). */
  function scanPatterns(text, compiled) {
    var list = compiled && Array.isArray(compiled.patterns) ? compiled.patterns : (Array.isArray(compiled) ? compiled : []);
    var out = [];
    if (!text || typeof text !== 'string') { return out; }
    list.forEach(function (p) {
      if (!p || !p.re) { return; }
      var re = new RegExp(p.re.source, p.re.flags.indexOf('g') >= 0 ? p.re.flags : p.re.flags + 'g'), m, guard = 0;
      while ((m = re.exec(text)) && guard++ < 10000) {
        if (m[0] === '') { re.lastIndex++; continue; }
        if (!nearKeyword(text, m.index, m.index + m[0].length, p.keywords, p.proximity)) { continue; }
        out.push({ type: 'SENSITIVE', label: p.name, category: 'personal', detector: 'instance:' + p.id, pattern: p.id, start: m.index, end: m.index + m[0].length, value: m[0] });
      }
    });
    return out.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
  }

  /** True when a value still holds a Leak Guard placeholder ([REDACTED_…] or an unresolved pseudonym token). */
  function hasPlaceholder(value) {
    var s = String(value == null ? '' : value);
    return /\[REDACTED_[A-Za-z0-9_]+\]/.test(s) || new RegExp(TOKEN_RE_SRC).test(s);
  }

  /** Modes that change outgoing text by themselves (no question): redact and pseudonymize. */
  function changesOutgoing(mode) { return mode === 'redact' || mode === 'pseudonymize'; }

  var api = {
    STORAGE_KEY: STORAGE_KEY,
    SKIP_KEY: SKIP_KEY,
    skipActive: skipActive,
    setSkip: setSkip,
    policyForced: policyForced,
    MODES: MODES,
    createSession: createSession,
    reserveText: reserve,
    pseudonymize: pseudonymize,
    pseudonymizeMessages: pseudonymizeMessages,
    unmap: unmap,
    unmapDeep: unmapDeep,
    createUnmapStream: createUnmapStream,
    hasPlaceholder: hasPlaceholder,
    changesOutgoing: changesOutgoing,
    TOKEN_RE: TOKEN_RE_SRC,
    CATEGORIES: CATEGORIES,
    DEFAULTS: DEFAULTS,
    DETECTORS: detectorList(),
    detectorList: detectorList,
    normalize: normalize,
    RECOMMENDED: RECOMMENDED,
    applyRecommended: applyRecommended,
    collectNames: collectNames,
    emailNames: emailNames,
    isEnabled: isEnabled,
    scan: scan,
    redact: redact,
    redactMessages: redactMessages,
    summarize: summarize,
    mask: mask,
    fromInstancePatterns: fromInstancePatterns,
    scanPatterns: scanPatterns,
    unsafeRegex: unsafeRegex,
    MODEL_MAP: MODEL_MAP,
    checks: { luhn: luhn, iban: ibanValid, verhoeff: verhoeff, steuerId: steuerIdValid, icaoDigit: icaoDigit, ipv6: ipv6Valid,
      nhs: nhsValid, sin: sinValid, insee: inseeValid }
  };
  root.SNELeakGuard = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
