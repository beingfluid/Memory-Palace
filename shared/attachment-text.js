/**
 * SNEAttachText — local text extraction for ServiceNow attachments (no DOM, no network; also module.exports).
 * Used by content/features/attachment-insights.js and the chat tool sn_attachment_insights.
 *
 *   kindOf(name, contentType) → 'text' | 'html' | 'eml' | 'docx' | 'xlsx' | 'pptx' | 'pdf' | 'image' | 'zip' | 'binary'
 *   decodeText(bytes) → string (UTF-8 / UTF-16 BOMs, windows-1252 fallback)
 *   htmlToText(html), parseEml(text) → { headers, text, attachments }
 *   docxText(zip) / xlsxText(zip) / pptxText(zip) → Promise<string>   (zip = a loaded JSZip instance)
 *   pdfText(bytes, inflate) → Promise<{ text, streams, note }>        (best effort: Flate / uncompressed content streams)
 *   extract({ name, contentType, bytes }, { JSZip, inflate }) → Promise<{ kind, text, note, entries? }>
 *   buildCorpus(items, header) → one Markdown input for the AI (nothing is clipped)
 *   validateProposals(values, fields) → { rows, dropped }               ("Fill fields from attachment")
 * Nothing is truncated here: the whole text goes to the AI (the provider's context window is the only limit).
 */
(function (root) {
  'use strict';

  var TEXT_EXT = /\.(txt|text|log|out|err|trace|trc|csv|tsv|json|ndjson|jsonl|xml|xsd|wsdl|xsl|xslt|md|markdown|yml|yaml|ini|cfg|conf|config|properties|env|js|mjs|ts|java|py|sql|sh|ps1|psm1|bat|cmd|cs|go|rb|php|pl|css|scss|less|svg|har|ics|vcf|diff|patch|rtf|tex)$/i;

  function ext(name) { var m = /\.([a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }

  function kindOf(name, contentType) {
    var e = ext(name), t = String(contentType || '').toLowerCase();
    if (e === 'eml' || t === 'message/rfc822') { return 'eml'; }
    if (e === 'docx' || /wordprocessingml/.test(t)) { return 'docx'; }
    if (e === 'xlsx' || /spreadsheetml/.test(t)) { return 'xlsx'; }
    if (e === 'pptx' || /presentationml/.test(t)) { return 'pptx'; }
    if (e === 'pdf' || t === 'application/pdf') { return 'pdf'; }
    if (/^(png|jpe?g|gif|webp|bmp)$/.test(e) || /^image\/(png|jpe?g|pjpeg|gif|webp|bmp)/.test(t)) { return 'image'; }
    if (e === 'zip' || /(^|\/)(x-)?zip(-compressed)?$/.test(t)) { return 'zip'; }
    if (/^(html?|xhtml)$/.test(e) || /html/.test(t)) { return 'html'; }
    if (TEXT_EXT.test(String(name || '')) || /^text\//.test(t) || /json|xml|javascript|csv|yaml|x-sh/.test(t)) { return 'text'; }
    return 'binary';
  }

  function toBytes(b) {
    if (!b) { return new Uint8Array(0); }
    if (b instanceof Uint8Array) { return b; }
    if (b.buffer instanceof ArrayBuffer && typeof b.byteLength === 'number') { return new Uint8Array(b.buffer, b.byteOffset || 0, b.byteLength); }
    return new Uint8Array(b);
  }

  function latin1(bytes) {
    var u = toBytes(bytes), out = [], CH = 0x8000;
    for (var i = 0; i < u.length; i += CH) { out.push(String.fromCharCode.apply(null, u.subarray(i, i + CH))); }
    return out.join('');
  }

  function decodeWith(enc, u) { try { return new TextDecoder(enc).decode(u); } catch (e) { return null; } }

  /** Bytes → text: honours BOMs, else UTF-8; many replacement characters → windows-1252. */
  function decodeText(bytes, charset) {
    var u = toBytes(bytes);
    if (u.length >= 3 && u[0] === 0xEF && u[1] === 0xBB && u[2] === 0xBF) { return decodeWith('utf-8', u.subarray(3)) || ''; }
    if (u.length >= 2 && u[0] === 0xFF && u[1] === 0xFE) { return decodeWith('utf-16le', u.subarray(2)) || ''; }
    if (u.length >= 2 && u[0] === 0xFE && u[1] === 0xFF) { return decodeWith('utf-16be', u.subarray(2)) || ''; }
    if (charset && !/^utf-?8$/i.test(charset)) {
      var c = decodeWith(String(charset).toLowerCase(), u);
      if (c != null) { return c; }
    }
    var s = decodeWith('utf-8', u);
    if (s == null) { return latin1(u); }
    var bad = (s.match(/\uFFFD/g) || []).length;
    if (bad > 8 && bad > s.length / 200) { return decodeWith('windows-1252', u) || latin1(u); }
    return s;
  }

  /** Mostly NUL bytes / control characters in the first 8 KB → binary. */
  function looksBinary(bytes) {
    var u = toBytes(bytes), n = Math.min(u.length, 8192), ctl = 0;
    for (var i = 0; i < n; i++) {
      var b = u[i];
      if (b === 0) { return true; }
      if (b < 9 || (b > 13 && b < 32)) { ctl++; }
    }
    return n > 0 && ctl / n > 0.1;
  }

  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', hellip: '...', copy: '(c)', reg: '(R)', trade: '(TM)', laquo: '"', raquo: '"', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', bull: '*', middot: '.' };
  function decodeEntities(s) {
    return String(s || '').replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, function (m, e) {
      if (e.charAt(0) === '#') {
        var code = e.charAt(1).toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        if (!isFinite(code) || code <= 0 || code > 0x10FFFF) { return m; }
        if (code === 0xA0) { return ' '; }
        try { return String.fromCodePoint(code); } catch (x) { return m; }
      }
      var k = e.toLowerCase();
      return Object.prototype.hasOwnProperty.call(ENT, k) ? ENT[k] : m;
    });
  }

  function tidy(s) {
    return String(s || '').replace(/\r\n?/g, '\n').replace(/[ \t\u00A0]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function htmlToText(html) {
    var s = String(html || '');
    s = s.replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|head|noscript|template)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|section|article|header|footer|li|tr|h[1-6]|blockquote|pre|table|ul|ol|dl|dt|dd)>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '- ')
      .replace(/<\/t[dh]>/gi, '\t')
      .replace(/<[^>]+>/g, '');
    return tidy(decodeEntities(s).replace(/\t\n/g, '\n'));
  }

  // ── E-mail (.eml) ──
  function b64ToBytes(b64) {
    var clean = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
    if (typeof atob === 'function') {
      try { var bin = atob(clean), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) { u[i] = bin.charCodeAt(i); } return u; } catch (e) { /* fall through */ }
    }
    if (typeof Buffer !== 'undefined') { return new Uint8Array(Buffer.from(clean, 'base64')); }
    return new Uint8Array(0);
  }
  function qpToBytes(s) {
    var t = String(s || '').replace(/=\r?\n/g, ''), out = [];
    for (var i = 0; i < t.length; i++) {
      var c = t.charAt(i);
      if (c === '=' && /^[0-9A-F]{2}$/i.test(t.substr(i + 1, 2))) { out.push(parseInt(t.substr(i + 1, 2), 16)); i += 2; }
      else { var code = t.charCodeAt(i); out.push(code > 255 ? 63 : code); }
    }
    return new Uint8Array(out);
  }
  /** RFC 2047 encoded words in headers: =?utf-8?B?…?= / =?iso-8859-1?Q?…?= */
  function decodeWords(s) {
    return String(s || '').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, function (m, cs, enc, data) {
      var bytes = enc.toLowerCase() === 'b' ? b64ToBytes(data) : qpToBytes(data.replace(/_/g, ' '));
      return decodeText(bytes, cs);
    }).replace(/\?=\s+=\?/g, '?==?');
  }
  function splitHead(raw) {
    var m = /\r?\n\r?\n/.exec(raw);
    var head = m ? raw.slice(0, m.index) : raw, body = m ? raw.slice(m.index + m[0].length) : '';
    var headers = {};
    head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).forEach(function (line) {
      var i = line.indexOf(':');
      if (i > 0) {
        var k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
        headers[k] = headers[k] ? headers[k] + ', ' + v : v;
      }
    });
    return { headers: headers, body: body };
  }
  function param(h, name) {
    var m = new RegExp(name + '\\s*=\\s*("([^"]*)"|[^;\\s]+)', 'i').exec(String(h || ''));
    return m ? (m[2] != null ? m[2] : m[1]) : '';
  }
  function partText(part, out, depth) {
    var p = splitHead(part);
    var ct = String(p.headers['content-type'] || 'text/plain').toLowerCase();
    var enc = String(p.headers['content-transfer-encoding'] || '').toLowerCase();
    var disp = String(p.headers['content-disposition'] || '');
    var fname = decodeWords(param(disp, 'filename') || param(p.headers['content-type'], 'name'));
    if (/^multipart\//.test(ct) && depth < 6) {
      var b = param(p.headers['content-type'], 'boundary');
      if (b) { splitMultipart(p.body, b).forEach(function (sub) { partText(sub, out, depth + 1); }); }
      return;
    }
    if (fname && /attachment/i.test(disp)) { out.attachments.push(fname); if (!/^text\//.test(ct)) { return; } }
    if (!/^text\//.test(ct) && !/^message\//.test(ct)) { if (fname) { out.attachments.indexOf(fname) < 0 && out.attachments.push(fname); } return; }
    var bytes = enc === 'base64' ? b64ToBytes(p.body) : enc === 'quoted-printable' ? qpToBytes(p.body) : null;
    var text = bytes ? decodeText(bytes, param(p.headers['content-type'], 'charset')) : p.body;
    if (/html/.test(ct)) { out.html.push(htmlToText(text)); } else { out.plain.push(text); }
  }
  function splitMultipart(body, boundary) {
    var parts = String(body || '').split(new RegExp('\\r?\\n?--' + boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:--)?[ \\t]*\\r?\\n?'));
    return parts.slice(1).filter(function (x) { return x && x.trim() && x.trim() !== '--'; });
  }
  function parseEml(raw) {
    var top = splitHead(String(raw || ''));
    var h = top.headers;
    var out = { plain: [], html: [], attachments: [] };
    partText(String(raw || ''), out, 0);
    var headers = {};
    ['from', 'to', 'cc', 'date', 'subject', 'reply-to', 'message-id'].forEach(function (k) { if (h[k]) { headers[k] = decodeWords(h[k]); } });
    var body = out.plain.length ? out.plain.join('\n\n') : out.html.join('\n\n');
    var lines = Object.keys(headers).map(function (k) { return k.charAt(0).toUpperCase() + k.slice(1) + ': ' + headers[k]; });
    if (out.attachments.length) { lines.push('Attachments: ' + out.attachments.join(', ')); }
    return { headers: headers, attachments: out.attachments, body: tidy(body), text: tidy(lines.join('\n') + '\n\n' + body) };
  }

  // ── Office Open XML (unzipped with JSZip) ──
  function xmlText(xml) { return decodeEntities(String(xml || '').replace(/<[^>]+>/g, '')); }
  function numOrder(a, b) { var x = /(\d+)\.xml$/.exec(a), y = /(\d+)\.xml$/.exec(b); return (x ? +x[1] : 0) - (y ? +y[1] : 0); }
  function files(zip, re) { var out = []; zip.forEach(function (path) { if (re.test(path)) { out.push(path); } }); return out.sort(numOrder); }
  function read(zip, path) { var f = zip.file(path); return f ? f.async('string') : Promise.resolve(''); }

  function wordXmlText(xml) {
    var s = String(xml || '')
      .replace(/<w:(instrText|delText)\b[^>]*>[\s\S]*?<\/w:\1>/g, '')
      .replace(/<w:tab\b[^>]*\/>/g, '\t').replace(/<w:(br|cr)\b[^>]*\/>/g, '\n')
      .replace(/<\/w:tc>/g, ' | ').replace(/<\/w:tr>/g, '\n').replace(/<\/w:p>/g, '\n');
    return tidy(xmlText(s));
  }
  function docxText(zip) {
    var parts = ['word/document.xml'].concat(files(zip, /^word\/(footnotes|endnotes|comments)\.xml$/), files(zip, /^word\/(header|footer)\d*\.xml$/));
    return Promise.all(parts.map(function (p) { return read(zip, p).then(function (x) { return { p: p, t: wordXmlText(x) }; }); })).then(function (list) {
      return list.filter(function (x) { return x.t; }).map(function (x) { return x.p === 'word/document.xml' ? x.t : '[' + x.p.replace(/^word\/|\.xml$/g, '') + ']\n' + x.t; }).join('\n\n');
    });
  }
  function colIndex(ref) {
    var m = /^([A-Z]+)/.exec(String(ref || '')), n = 0;
    if (!m) { return -1; }
    for (var i = 0; i < m[1].length; i++) { n = n * 26 + (m[1].charCodeAt(i) - 64); }
    return n - 1;
  }
  function xlsxText(zip) {
    return Promise.all([read(zip, 'xl/sharedStrings.xml'), read(zip, 'xl/workbook.xml')]).then(function (r) {
      var shared = [];
      String(r[0] || '').replace(/<si\b[^>]*>([\s\S]*?)<\/si>/g, function (m, si) {
        var t = [];
        si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').replace(/<t\b[^>]*>([\s\S]*?)<\/t>/g, function (mm, x) { t.push(decodeEntities(x)); return mm; });
        shared.push(t.join(''));
        return m;
      });
      var names = [];
      String(r[1] || '').replace(/<sheet\b[^>]*\bname="([^"]*)"/g, function (m, n) { names.push(decodeEntities(n)); return m; });
      var sheets = files(zip, /^xl\/worksheets\/sheet\d+\.xml$/);
      return Promise.all(sheets.map(function (p) { return read(zip, p); })).then(function (xmls) {
        return xmls.map(function (xml, si) {
          var rows = [];
          String(xml || '').replace(/<row\b[^>]*>([\s\S]*?)<\/row>/g, function (m, row) {
            var cells = [];
            row.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, function (mm, attrs, inner) {
              var ref = (/\br="([A-Z]+\d+)"/.exec(attrs) || [])[1], type = (/\bt="([^"]+)"/.exec(attrs) || [])[1] || '';
              var v = (/<v>([\s\S]*?)<\/v>/.exec(inner || '') || [])[1];
              var val;
              if (type === 's') { val = shared[parseInt(v, 10)] != null ? shared[parseInt(v, 10)] : ''; }
              else if (type === 'inlineStr') { val = xmlText((/<is>([\s\S]*?)<\/is>/.exec(inner || '') || [])[1] || ''); }
              else if (type === 'b') { val = v === '1' ? 'TRUE' : 'FALSE'; }
              else { val = v != null ? decodeEntities(v) : ''; }
              var ci = ref ? colIndex(ref) : cells.length;
              while (cells.length < ci) { cells.push(''); }
              cells[ci] = String(val).replace(/\t|\r?\n/g, ' ');
              return mm;
            });
            if (cells.some(function (c) { return c !== '' && c != null; })) { rows.push(cells.join('\t')); }
            return m;
          });
          return 'Sheet: ' + (names[si] || ('Sheet' + (si + 1))) + '\n' + rows.join('\n');
        }).join('\n\n');
      });
    });
  }
  function slideText(xml) {
    var s = String(xml || '').replace(/<a:br\b[^>]*\/>/g, '\n').replace(/<\/a:p>/g, '\n');
    var t = [];
    s.replace(/<a:t>([\s\S]*?)<\/a:t>|(\n)/g, function (m, x, nl) { t.push(nl ? '\n' : decodeEntities(x)); return m; });
    return tidy(t.join(''));
  }
  function pptxText(zip) {
    var slides = files(zip, /^ppt\/slides\/slide\d+\.xml$/), notes = files(zip, /^ppt\/notesSlides\/notesSlide\d+\.xml$/);
    return Promise.all(slides.map(function (p) { return read(zip, p); })).then(function (xs) {
      return Promise.all(notes.map(function (p) { return read(zip, p); })).then(function (ns) {
        var noteBy = {};
        notes.forEach(function (p, i) { var m = /(\d+)\.xml$/.exec(p); if (m) { noteBy[m[1]] = slideText(ns[i]); } });
        return xs.map(function (x, i) {
          var num = (/(\d+)\.xml$/.exec(slides[i]) || [])[1] || String(i + 1);
          var n = noteBy[num] && noteBy[num].replace(/^\d+$/, '').trim();
          return 'Slide ' + num + ':\n' + slideText(x) + (n ? '\nNotes: ' + n : '');
        }).join('\n\n');
      });
    });
  }

  // ── PDF (best effort, no pdf.js): text operators of Flate / uncompressed content streams ──
  function pdfString(s, i) {
    // s[i] === '(' → literal string with escapes and balanced parentheses; returns { text, end }
    var depth = 1, out = '';
    for (var j = i + 1; j < s.length; j++) {
      var c = s.charAt(j);
      if (c === '\\') {
        var n = s.charAt(++j);
        if (n === 'n') { out += '\n'; } else if (n === 'r') { out += '\r'; } else if (n === 't') { out += '\t'; }
        else if (n === 'b' || n === 'f') { /* ignore */ }
        else if (/[0-7]/.test(n)) { var oct = n; while (oct.length < 3 && /[0-7]/.test(s.charAt(j + 1))) { oct += s.charAt(++j); } out += String.fromCharCode(parseInt(oct, 8)); }
        else if (n === '\r') { if (s.charAt(j + 1) === '\n') { j++; } }
        else if (n === '\n') { /* line continuation */ }
        else { out += n; }
        continue;
      }
      if (c === '(') { depth++; } else if (c === ')') { depth--; if (!depth) { return { text: out, end: j + 1 }; } }
      out += c;
    }
    return { text: out, end: s.length };
  }
  function hexString(h) {
    var x = h.replace(/[^0-9a-f]/gi, '');
    if (x.length % 2) { x += '0'; }
    var bytes = [];
    for (var i = 0; i < x.length; i += 2) { bytes.push(parseInt(x.substr(i, 2), 16)); }
    // 2-byte glyph codes (CID fonts, often UTF-16BE-like): use them when most high bytes are 0
    if (bytes.length >= 4 && bytes.length % 2 === 0) {
      var zero = 0;
      for (var k = 0; k < bytes.length; k += 2) { if (bytes[k] === 0) { zero++; } }
      if (zero >= bytes.length / 4) { var u = ''; for (var m = 0; m < bytes.length; m += 2) { u += String.fromCharCode(bytes[m] * 256 + bytes[m + 1]); } return u; }
    }
    return String.fromCharCode.apply(null, bytes);
  }
  function fromPdfDoc(s) {
    // UTF-16BE strings start with FE FF
    if (s.charCodeAt(0) === 0xFE && s.charCodeAt(1) === 0xFF) { var u = ''; for (var i = 2; i + 1 < s.length; i += 2) { u += String.fromCharCode(s.charCodeAt(i) * 256 + s.charCodeAt(i + 1)); } return u; }
    return s;
  }
  /** Text shown by one content stream (Tj, TJ, ', "), with line breaks for T*, Td/TD with a y move, ET. */
  function contentText(s) {
    if (!/\bBT\b/.test(s)) { return ''; }
    var out = '', i = 0, stack = [], inArr = false, arrText = '', L = s.length;
    function emit(t) { out += fromPdfDoc(t); }
    while (i < L) {
      var c = s.charAt(i);
      if (c === '%') { while (i < L && s.charAt(i) !== '\n' && s.charAt(i) !== '\r') { i++; } continue; }
      if (c === '(') { var r = pdfString(s, i); if (inArr) { arrText += r.text; } else { stack.push({ str: r.text }); } i = r.end; continue; }
      if (c === '<' && s.charAt(i + 1) !== '<') { var e = s.indexOf('>', i); var hs = hexString(s.slice(i + 1, e < 0 ? L : e)); if (inArr) { arrText += hs; } else { stack.push({ str: hs }); } i = e < 0 ? L : e + 1; continue; }
      if (c === '[') { inArr = true; arrText = ''; i++; continue; }
      if (c === ']') { inArr = false; stack.push({ str: arrText }); i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      var m = /^(-?\d*\.?\d+|[A-Za-z'"*]+|\/[^\s/<>()[\]]+|<<|>>|[{}])/.exec(s.slice(i, i + 64));
      if (!m) { i++; continue; }
      var tok = m[1];
      i += tok.length;
      if (inArr) {
        var n = parseFloat(tok);
        if (isFinite(n) && n < -180 && arrText && !/\s$/.test(arrText)) { arrText += ' '; }
        continue;
      }
      if (/^-?\d*\.?\d+$/.test(tok)) { stack.push({ num: parseFloat(tok) }); continue; }
      if (tok === 'Tj' || tok === 'TJ') { var a = stack.pop(); if (a && a.str != null) { emit(a.str); } stack = []; continue; }
      if (tok === "'" || tok === '"') { var b2 = stack.pop(); out += '\n'; if (b2 && b2.str != null) { emit(b2.str); } stack = []; continue; }
      if (tok === 'T*') { out += '\n'; stack = []; continue; }
      if (tok === 'Td' || tok === 'TD') {
        var ty = stack.length >= 1 ? stack[stack.length - 1].num : 0, tx = stack.length >= 2 ? stack[stack.length - 2].num : 0;
        if (ty) { out += '\n'; } else if (tx > 0 && out && !/\s$/.test(out)) { out += ' '; }
        stack = []; continue;
      }
      if (tok === 'Tm') { if (out && !/\n$/.test(out)) { out += '\n'; } stack = []; continue; }
      if (tok === 'ET') { if (out && !/\n$/.test(out)) { out += '\n'; } stack = []; continue; }
      if (/^[A-Za-z]/.test(tok)) { stack = []; }
    }
    return out;
  }
  function pdfText(bytes, inflate) {
    var u = toBytes(bytes), s = latin1(u);
    if (s.slice(0, 1024).indexOf('%PDF') < 0) { return Promise.resolve({ text: '', streams: 0, note: 'Not a PDF file.' }); }
    var jobs = [], re = /stream(\r\n|\n|\r)/g, m, encrypted = /\/Encrypt\b/.test(s);
    while ((m = re.exec(s))) {
      if (s.slice(Math.max(0, m.index - 3), m.index) === 'end') { continue; }
      var start = m.index + m[0].length;
      var dictStart = s.lastIndexOf('obj', m.index);
      var dict = dictStart >= 0 ? s.slice(dictStart, m.index) : '';
      var lenM = /\/Length\s+(\d+)\b(?!\s+\d+\s+R)/.exec(dict);
      var end = lenM ? start + parseInt(lenM[1], 10) : -1;
      if (end < start || s.slice(end, end + 20).indexOf('endstream') < 0) { end = s.indexOf('endstream', start); }
      if (end < 0) { break; }
      re.lastIndex = end;
      if (/\/Subtype\s*\/Image|\/(DCTDecode|JPXDecode|CCITTFaxDecode|JBIG2Decode)\b/.test(dict)) { continue; }
      if (/\/Type\s*\/(XRef|ObjStm)\b/.test(dict)) { continue; }
      var flate = /\/FlateDecode\b|\/Fl\b/.test(dict), other = /\/Filter\b/.test(dict) && !flate;
      if (other) { continue; }
      jobs.push({ data: u.subarray(start, end), flate: flate });
    }
    var done = 0;
    return jobs.reduce(function (p, j) {
      return p.then(function (acc) {
        var get = j.flate ? (inflate ? Promise.resolve(inflate(j.data)).catch(function () { return null; }) : Promise.resolve(null)) : Promise.resolve(j.data);
        return get.then(function (raw) {
          if (raw && raw.length) { var t = contentText(latin1(raw)); if (t.trim()) { acc.push(t); done++; } }
          return acc;
        });
      });
    }, Promise.resolve([])).then(function (parts) {
      var text = tidy(parts.join('\n'));
      var note = 'PDF text extracted locally (best effort: no layout, some fonts may not decode).';
      if (encrypted) { note = 'The PDF is encrypted, so its text could not be read.'; text = ''; }
      else if (!text) { note = 'No readable text in this PDF (it may be scanned images or use an unsupported font encoding).'; }
      return { text: text, streams: done, note: note };
    });
  }

  // ── Dispatcher ──
  function ooxml(kind, bytes, JSZip) {
    if (!JSZip) { return Promise.reject(new Error('The unzip library (JSZip) is not loaded.')); }
    return JSZip.loadAsync(toBytes(bytes)).then(function (zip) {
      return kind === 'docx' ? docxText(zip) : kind === 'xlsx' ? xlsxText(zip) : pptxText(zip);
    });
  }

  function extract(file, deps) {
    deps = deps || {};
    var name = String(file && file.name || ''), bytes = toBytes(file && file.bytes);
    var kind = kindOf(name, file && file.contentType);
    var depth = deps.depth || 0;
    function done(text, note, extra) { var o = { kind: kind, text: String(text || ''), note: note || '' }; if (extra) { Object.keys(extra).forEach(function (k) { o[k] = extra[k]; }); } return o; }
    try {
      if (kind === 'image') { return Promise.resolve(done('', 'Image: sent to the AI as a picture (needs a vision-capable model).', { image: true })); }
      if (kind === 'text') { return Promise.resolve(looksBinary(bytes) ? done('', 'Looks like a binary file; no text extracted.') : done(decodeText(bytes))); }
      if (kind === 'html') { return Promise.resolve(done(htmlToText(decodeText(bytes)))); }
      if (kind === 'eml') { var em = parseEml(decodeText(bytes)); return Promise.resolve(done(em.text, '', { headers: em.headers })); }
      if (kind === 'pdf') { return pdfText(bytes, deps.inflate).then(function (r) { return done(r.text, r.note); }); }
      if (kind === 'docx' || kind === 'xlsx' || kind === 'pptx') { return ooxml(kind, bytes, deps.JSZip).then(function (t) { return done(t); }); }
      if (kind === 'zip') {
        if (!deps.JSZip) { return Promise.reject(new Error('The unzip library (JSZip) is not loaded.')); }
        return deps.JSZip.loadAsync(bytes).then(function (zip) {
          var entries = [];
          zip.forEach(function (path, f) { if (!f.dir) { entries.push({ path: path, f: f }); } });
          var list = entries.map(function (e) { return e.path + (e.f._data && e.f._data.uncompressedSize != null ? ' (' + e.f._data.uncompressedSize + ' bytes)' : ''); });
          return entries.reduce(function (p, e) {
            return p.then(function (acc) {
              var k = kindOf(e.path, '');
              if (depth > 0 || k === 'binary' || k === 'image' || k === 'zip') { return acc; }
              return e.f.async('uint8array').then(function (b) {
                return extract({ name: e.path, bytes: b }, { JSZip: deps.JSZip, inflate: deps.inflate, depth: depth + 1 }).then(function (r) {
                  if (r.text) { acc.push('=== ' + e.path + ' ===\n' + r.text); }
                  return acc;
                }, function () { return acc; });
              });
            });
          }, Promise.resolve([])).then(function (texts) {
            return done('Files in the archive:\n' + list.map(function (x) { return '- ' + x; }).join('\n') + (texts.length ? '\n\n' + texts.join('\n\n') : ''),
              texts.length ? '' : 'No text files inside the archive.', { entries: list });
          });
        });
      }
      if (!looksBinary(bytes) && bytes.length) { kind = 'text'; return Promise.resolve(done(decodeText(bytes))); }
      return Promise.resolve(done('', 'Binary file type: no text could be extracted locally.'));
    } catch (e) { return Promise.reject(e); }
  }

  function size(n) {
    n = Number(n) || 0;
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B';
  }

  /** items: [{ name, contentType, size, created, createdBy, kind, text, note, image }] → one AI input (nothing clipped). */
  function buildCorpus(items, header) {
    var out = header ? [String(header).trim(), ''] : [];
    (items || []).forEach(function (it, i) {
      out.push('### Attachment ' + (i + 1) + ': ' + it.name);
      out.push('Type: ' + (it.contentType || it.kind || '?') + ' · ' + size(it.size) + (it.created ? ' · added ' + it.created : '') + (it.createdBy ? ' by ' + it.createdBy : ''));
      if (it.note) { out.push('Note: ' + it.note); }
      if (it.image) { out.push('(Image attached to this request as picture #' + (it.imageIndex || '?') + '.)'); }
      out.push('');
      if (it.text) { out.push('```'); out.push(String(it.text).replace(/```/g, "'''")); out.push('```'); }
      else if (!it.image) { out.push('(no text)'); }
      out.push('');
    });
    return out.join('\n');
  }

  // ── "Fill fields from attachment": the AI's {values} → validated rows for the field diff ──
  function norm(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
  /**
   * values: { field: value } (from the AI); fields: [{ name, label, type, value, display, reference?, choices? }]
   * → { rows: [{ name, label, before, after, value, display, reference, lookup }], dropped: [{ name, reason }] }
   * Only writable fields that the form lists are kept; choices map to their values; references need a lookup
   * (lookup = the display text to resolve) unless a 32-char sys_id is given.
   */
  function validateProposals(values, fields) {
    var byName = {}, byLabel = {};
    (fields || []).forEach(function (f) { byName[f.name] = f; if (f.label) { byLabel[norm(f.label)] = f; } });
    var rows = [], dropped = [], seen = {};
    Object.keys(values || {}).forEach(function (key) {
      var f = byName[key] || byName[norm(key)] || byLabel[norm(key)];
      var raw = values[key];
      if (raw && typeof raw === 'object') { raw = raw.value != null ? raw.value : raw.display_value != null ? raw.display_value : raw.sys_id; }
      var v = raw == null ? '' : String(raw).trim();
      if (!f) { dropped.push({ name: key, reason: 'not an editable field on this form' }); return; }
      if (seen[f.name]) { return; }
      if (!v) { return; }
      var row = { name: f.name, label: f.label || f.name, before: f.display || f.value || '', value: v, display: v, reference: f.reference || '' };
      if (f.choices && f.choices.length) {
        var c = f.choices.filter(function (x) { return x.value === v; })[0] || f.choices.filter(function (x) { return norm(x.label) === norm(v) || norm(x.value) === norm(v); })[0];
        if (!c) { dropped.push({ name: f.name, reason: '"' + v + '" is not one of the choices' }); return; }
        row.value = c.value; row.display = c.label;
        var cur = f.choices.filter(function (x) { return x.value === f.value; })[0];
        row.before = cur ? cur.label : (f.value || '');
      } else if (f.reference) {
        if (/^[0-9a-f]{32}$/i.test(v)) { row.value = v.toLowerCase(); row.display = ''; row.lookup = ''; row.needsDisplay = true; }
        else { row.lookup = v; row.value = ''; }
      } else if (/^boolean$/.test(f.type || '')) {
        if (/^(true|yes|1|on|checked)$/i.test(v)) { row.value = 'true'; } else if (/^(false|no|0|off|unchecked)$/i.test(v)) { row.value = 'false'; }
        else { dropped.push({ name: f.name, reason: 'not true / false: "' + v + '"' }); return; }
        row.display = row.value;
      }
      if (!f.reference && norm(row.value) === norm(f.value)) { return; }
      seen[f.name] = true;
      rows.push(row);
    });
    return { rows: rows, dropped: dropped };
  }

  var api = {
    kindOf: kindOf, ext: ext, decodeText: decodeText, looksBinary: looksBinary, decodeEntities: decodeEntities, htmlToText: htmlToText,
    parseEml: parseEml, decodeWords: decodeWords, docxText: docxText, xlsxText: xlsxText, pptxText: pptxText,
    contentText: contentText, pdfText: pdfText, extract: extract, buildCorpus: buildCorpus, size: size,
    validateProposals: validateProposals, latin1: latin1
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (root && !root.SNEAttachText) { root.SNEAttachText = api; }
})(typeof self !== 'undefined' ? self : this);
