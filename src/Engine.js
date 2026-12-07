/**
 * Kleros draft engine and parsing helpers. The mechanism is a ranked-preference
 * draft: random serial dictatorship (seeded order), or serial dictatorship when
 * ordered by timestamp, followed by teacher resolution and a random fill.
 *
 * Pure JavaScript: no Apps Script services, so the same file runs in the
 * Apps Script runtime and in Node (`npm test`). Never log student data here.
 */
var Engine = (function () {
  var DEFAULT_SENTINEL = 'No Preference - Surprise Me';
  var MAX_CHOICES = 5;

  // ---------- seeded randomness ----------
  function xmur3(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** Independent deterministic stream per (seed, stream name). */
  function rng(seed, stream) { return mulberry32(xmur3(String(seed) + '|' + stream)()); }
  function shuffle(arr, r) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(r() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function newSeed() {
    var s = '';
    var chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    for (var i = 0; i < 10; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
    return s;
  }

  // ---------- normalizers ----------
  function str(v) { return v == null ? '' : String(v); }
  function normEmail(v) { return str(v).trim().toLowerCase(); }
  function canon(v) { return str(v).replace(/\s+/g, ' ').trim().toLowerCase(); }

  /** "2", 2, "P2", "Per. 2", "period 2 ", "US Gov: Period 2" -> "Period 2". */
  function normPeriod(v) {
    var t = str(v).replace(/\s+/g, ' ').trim();
    if (!t) return '';
    var m = t.match(/period\s*(\d+)/i) || t.match(/^(?:p|per\.?)\s*(\d+)$/i) || t.match(/^(\d+)$/);
    return m ? 'Period ' + Number(m[1]) : t;
  }

  /** Trim, collapse spaces, and title-case names typed all-lower or ALL-UPPER. */
  function cleanName(v) {
    var t = str(v).replace(/\s+/g, ' ').trim();
    if (t && /[a-z]/i.test(t) && (t === t.toLowerCase() || t === t.toUpperCase())) {
      t = t.toLowerCase().replace(/(^|[\s\-'])([a-z])/g, function (m, p, c) { return p + c.toUpperCase(); });
    }
    return t;
  }

  /** Map of canon(item) -> exact item string, for tolerant matching of whitespace/case. */
  function itemIndex(items) {
    var idx = {};
    items.forEach(function (it) { var name = typeof it === 'string' ? it : it.item; idx[canon(name)] = name; });
    return idx;
  }

  /**
   * Normalize a ranked list: trim, drop blanks, stop at the first sentinel,
   * drop repeats (keep first), drop strings that are not items.
   */
  function normalizeChoices(raw, sentinel, idx) {
    var sent = canon(sentinel || DEFAULT_SENTINEL);
    var seen = {}, list = [], repeats = [], unknown = [], hitSentinel = false;
    for (var i = 0; i < raw.length; i++) {
      var v = str(raw[i]).trim();
      if (!v) continue;
      if (canon(v) === sent) { hitSentinel = true; break; }
      var item = idx ? idx[canon(v)] : v;
      if (idx && !item) { unknown.push(v); continue; }
      if (seen[item]) { repeats.push(item); continue; }
      seen[item] = true;
      list.push(item);
    }
    return { list: list, repeats: repeats, unknown: unknown, hitSentinel: hitSentinel };
  }

  /**
   * Follow-up picks (the live round after Phase A) keyed by email or student key.
   * Accepts 'Item' or {item, at}. An empty item, or the sentinel, means the student
   * chose No Preference and joins the Phase C fill. Returns {key: {item, at}}.
   */
  function normFollowUp(raw, sentinel, idx) {
    var sent = canon(sentinel || DEFAULT_SENTINEL);
    var out = {};
    Object.keys(raw || {}).forEach(function (k) {
      var v = raw[k];
      if (v == null) return;
      var item = str(typeof v === 'object' ? v.item : v).trim();
      var at = typeof v === 'object' ? str(v.at) : '';
      var key = normEmail(k);
      if (!item || canon(item) === sent || canon(item) === 'no preference') out[key] = { item: '', at: at };
      else out[key] = { item: (idx && idx[canon(item)]) || item, at: at };
    });
    return out;
  }

  function toMs(v) {
    if (v == null || v === '') return null;
    if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? null : v.getTime();
    if (typeof v === 'number') return v;
    var ms = Date.parse(String(v));
    return isNaN(ms) ? null : ms;
  }

  // ---------- labels ----------
  /**
   * First name + last initial; extend the last name within a period until
   * unique ("Yara Ka." / "Yara Ko."). students: [{key, first, last, period}].
   * Returns {key: label}.
   */
  function buildLabels(students) {
    var out = {};
    var byPeriod = {};
    students.forEach(function (s) { (byPeriod[s.period] = byPeriod[s.period] || []).push(s); });
    Object.keys(byPeriod).forEach(function (p) {
      var group = byPeriod[p];
      var k = {};
      group.forEach(function (s) { k[s.key] = 1; });
      function label(s) {
        var last = s.last || '';
        if (!last) return s.first || '(no name)';
        return k[s.key] >= last.length ? s.first + ' ' + last : s.first + ' ' + last.slice(0, k[s.key]) + '.';
      }
      for (var guard = 0; guard < 40; guard++) {
        var seen = {};
        group.forEach(function (s) { var l = label(s); (seen[l] = seen[l] || []).push(s); });
        var changed = false;
        Object.keys(seen).forEach(function (l) {
          if (seen[l].length < 2) return;
          seen[l].forEach(function (s) {
            if (k[s.key] < (s.last || '').length) { k[s.key]++; changed = true; }
          });
        });
        if (!changed) break;
      }
      var final = {};
      group.forEach(function (s) { var l = label(s); (final[l] = final[l] || []).push(s); });
      Object.keys(final).forEach(function (l) {
        var g = final[l];
        g.forEach(function (s, i) { out[s.key] = g.length > 1 ? l + ' (' + (i + 1) + ')' : l; });
      });
    });
    return out;
  }

  // ---------- table parsing (roster CSV / pasted sheet) ----------
  function parseTable(text) {
    text = str(text).replace(/^﻿/, '');
    var firstLine = text.split(/\r?\n/)[0] || '';
    var delim = firstLine.indexOf('\t') >= 0 || (text.indexOf('\t') >= 0 && text.indexOf(',') < 0) ? '\t' : ',';
    var rows = [], row = [], field = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (q) {
        if (c === '"') { if (text.charAt(i + 1) === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"' && field === '') q = true;
      else if (c === delim) { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text.charAt(i + 1) === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return str(x).trim() !== ''; }); });
  }

  /** First row that looks like a header (name/email words), else 0. */
  function detectHeaderRow(rows) {
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      var hits = rows[i].filter(function (h) { return /name|e-?mail|section|period/i.test(str(h)); }).length;
      if (hits >= 2) return i;
    }
    return 0;
  }

  function findCol(header, patterns, avoid) {
    for (var p = 0; p < patterns.length; p++) {
      for (var i = 0; i < header.length; i++) {
        var h = str(header[i]).trim();
        if (patterns[p].test(h) && !(avoid && avoid.test(h))) return i;
      }
    }
    return -1;
  }

  function guessRosterMap(header) {
    return {
      email: findCol(header, [/^e-?mail/i, /e-?mail/i]),
      first: findCol(header, [/^first\s*name/i, /first/i, /given/i]),
      last: findCol(header, [/^last\s*name/i, /last/i, /surname|family/i]),
      fullName: findCol(header, [/^(student\s*)?name$/i, /full\s*name/i]),
      period: findCol(header, [/period/i, /section/i, /class/i])
    };
  }

  /**
   * rows: parsed table; map: column indices (-1 = absent); constPeriod used
   * when map.period < 0. Returns [{email, first, last, period}].
   */
  function buildRoster(rows, headerRow, map, constPeriod) {
    var out = [];
    for (var i = headerRow + 1; i < rows.length; i++) {
      var r = rows[i];
      var get = function (c) { return c >= 0 ? str(r[c]).trim() : ''; };
      var first = get(map.first), last = get(map.last);
      if ((!first || !last) && map.fullName >= 0) {
        var full = get(map.fullName);
        if (full.indexOf(',') >= 0) { last = last || full.split(',')[0].trim(); first = first || full.split(',').slice(1).join(',').trim(); }
        else { var parts = full.split(/\s+/); first = first || parts[0] || ''; last = last || parts.slice(1).join(' '); }
      }
      var email = normEmail(get(map.email));
      if (!first && !last && !email) continue;
      var period = normPeriod(map.period >= 0 ? get(map.period) : constPeriod);
      out.push({ email: email, first: cleanName(first), last: cleanName(last), period: period });
    }
    return out;
  }

  // ---------- source (Form responses) mapping ----------
  /** Guess {timestamp, email, first, last, period, choices[]} as header names. */
  function guessFieldMap(header) {
    var h = header.map(function (x) { return str(x).trim(); });
    function name(i) { return i >= 0 ? h[i] : ''; }
    var choiceCols = [];
    h.forEach(function (x, i) {
      var m = x.match(/(\d+)\s*(st|nd|rd|th)?\s*choice/i) || x.match(/choice\s*#?\s*(\d+)/i);
      var words = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
      var w = x.match(/^(first|second|third|fourth|fifth)\s+choice/i);
      var n = m ? Number(m[1]) : (w ? words[w[1].toLowerCase()] : 0);
      if (n) choiceCols.push({ n: n, name: x });
    });
    choiceCols.sort(function (a, b) { return a.n - b.n; });
    return {
      timestamp: name(findCol(h, [/^timestamp$/i, /time/i])),
      email: name(findCol(h, [/^email address$/i, /e-?mail/i])),
      first: name(findCol(h, [/^first\s*name/i, /first name/i], /choice/i)),
      last: name(findCol(h, [/^last\s*name/i, /last name/i], /choice/i)),
      period: name(findCol(h, [/period/i, /^class/i, /section/i], /choice/i)),
      choices: choiceCols.slice(0, MAX_CHOICES).map(function (c) { return c.name; })
    };
  }

  /** Scan choice columns for a sentinel-looking value. */
  function detectSentinel(header, rows, fieldMap) {
    var cols = (fieldMap.choices || []).map(function (n) { return header.indexOf(n); }).filter(function (i) { return i >= 0; });
    for (var r = 0; r < rows.length; r++) {
      for (var c = 0; c < cols.length; c++) {
        var v = str(rows[r][cols[c]]).trim();
        if (/no\s*preference|surprise/i.test(v)) return v;
      }
    }
    return DEFAULT_SENTINEL;
  }

  /** header + data rows (no header) -> raw submissions. */
  function mapSourceRows(header, rows, fieldMap) {
    var h = header.map(function (x) { return str(x).trim(); });
    function col(n) { return n ? h.indexOf(str(n).trim()) : -1; }
    var c = {
      ts: col(fieldMap.timestamp), email: col(fieldMap.email), first: col(fieldMap.first),
      last: col(fieldMap.last), period: col(fieldMap.period),
      choices: (fieldMap.choices || []).map(col)
    };
    var out = [];
    rows.forEach(function (r, i) {
      var get = function (k) { return k >= 0 ? r[k] : ''; };
      var choices = c.choices.map(function (k) { return k >= 0 ? str(r[k]) : ''; });
      var email = get(c.email);
      if (!str(email).trim() && !choices.some(function (x) { return x.trim(); })) return; // empty row
      out.push({
        row: i + 2, email: normEmail(email), rawEmail: str(email), timestamp: toMs(get(c.ts)),
        first: cleanName(get(c.first)), last: cleanName(get(c.last)),
        period: normPeriod(get(c.period)), rawPeriod: str(get(c.period)), choices: choices
      });
    });
    return out;
  }

  // ---------- submission screening ----------
  /** Cutoff + duplicate rules. Mutates rows with included/excludeReason; returns {email: row}. */
  function screenSubmissions(rows, cutoffMs) {
    var candidates = {};
    rows.forEach(function (r) {
      r.included = false; r.excludeReason = '';
      if (!r.email) { r.excludeReason = 'No email'; return; }
      if (cutoffMs != null && r.timestamp != null && r.timestamp > cutoffMs) { r.excludeReason = 'After cutoff'; return; }
      (candidates[r.email] = candidates[r.email] || []).push(r);
    });
    var accepted = {};
    Object.keys(candidates).forEach(function (e) {
      var list = candidates[e].slice().sort(function (a, b) {
        return ((a.timestamp || 0) - (b.timestamp || 0)) || (a.row - b.row);
      });
      var win = list[list.length - 1];
      win.included = true;
      accepted[e] = win;
      list.slice(0, -1).forEach(function (r) { r.excludeReason = 'Duplicate: later submission used (row ' + win.row + ')'; });
    });
    return accepted;
  }

  // ---------- the draft ----------
  /**
   * input = {
   *   roster: [{email, first, last, period}],   // may be empty (submissions-only)
   *   submissions: [raw from mapSourceRows],
   *   items: [{item, capacity, pool}],
   *   settings: {seed, order:'random'|'timestamp', cutoffMs, sentinel, poolScope:'period'|'shared',
   *              teacherAssignments:{email:item}, overridePools:{pool:true}, lockedIn:{email:item},
   *              followUpPicks:{email:item|{item,at}},
   *              handEdits:[{key, item, afterFill}]}   // teacher changes from the roster table
   * }
   */
  function runDraft(input) {
    var S = input.settings || {};
    var seed = S.seed || 'seed';
    var sentinel = S.sentinel || DEFAULT_SENTINEL;
    var shared = S.poolScope === 'shared';
    var ta = S.teacherAssignments || {};
    var overrides = S.overridePools || {};
    var lockedIn = S.lockedIn || {};
    var subs = (input.submissions || []).map(function (r) { var o = {}; for (var k in r) o[k] = r[k]; return o; });
    var items = input.items || [];
    var idx = itemIndex(items);
    var followUp = normFollowUp(S.followUpPicks, sentinel, idx);
    var handEdits = (S.handEdits || []).map(function (e) {
      return { key: normEmail(e.key), item: idx[canon(e.item)] || str(e.item), afterFill: !!e.afterFill };
    });

    var accepted = screenSubmissions(subs, S.cutoffMs == null ? null : S.cutoffMs);

    // --- students ---
    var students = [], byKey = {};
    var rosterByName = {}, nameCount = {};
    (input.roster || []).forEach(function (r) {
      var key = r.email ? normEmail(r.email) : 'name:' + canon(r.first + ' ' + r.last);
      if (byKey[key]) return; // duplicate roster line
      var s = { key: key, email: normEmail(r.email), first: cleanName(r.first), last: cleanName(r.last),
        period: normPeriod(r.period), onRoster: true, sub: null };
      byKey[key] = s; students.push(s);
      var nk = canon(s.first + ' ' + s.last);
      nameCount[nk] = (nameCount[nk] || 0) + 1; rosterByName[nk] = s;
    });
    var checks = { afterCutoff: [], duplicates: 0, noEmail: 0, notOnRoster: [], nonSubmitters: [],
      emptyLists: [], repeats: [], unknownItems: {}, periodMismatch: [], shortfall: [] };

    Object.keys(accepted).sort().forEach(function (email) {
      var sub = accepted[email];
      var s = byKey[email];
      if (!s) {
        var nk = canon(sub.first + ' ' + sub.last);
        var byName = nameCount[nk] === 1 ? rosterByName[nk] : null;
        if (byName && !byName.email && !byName.sub) s = byName;
      }
      if (!s) {
        s = { key: email, email: email, first: sub.first, last: sub.last, period: sub.period,
          onRoster: false, sub: null };
        byKey[email] = s; students.push(s);
        if ((input.roster || []).length) checks.notOnRoster.push(s);
      } else if (sub.period && s.period && sub.period !== s.period) {
        checks.periodMismatch.push({ s: s, said: sub.period });
      }
      s.sub = sub;
    });

    subs.forEach(function (r) {
      if (r.excludeReason === 'After cutoff') checks.afterCutoff.push(r);
      else if (r.excludeReason === 'No email') checks.noEmail++;
      else if (/^Duplicate/.test(r.excludeReason)) checks.duplicates++;
    });

    var labels = buildLabels(students);
    students.forEach(function (s) {
      s.label = labels[s.key];
      s.timestamp = s.sub ? s.sub.timestamp : null;
      var n = s.sub ? normalizeChoices(s.sub.choices, sentinel, idx) : { list: [], repeats: [], unknown: [] };
      s.list = n.list;
      if (!s.sub && s.onRoster) checks.nonSubmitters.push(s);
      if (s.sub && !n.list.length) checks.emptyLists.push(s);
      if (n.repeats.length) checks.repeats.push({ s: s, items: n.repeats });
      n.unknown.forEach(function (u) { checks.unknownItems[u] = (checks.unknownItems[u] || 0) + 1; });
      s.pool = shared ? 'Shared' : s.period;
    });

    // --- pools ---
    var poolNames = {};
    students.forEach(function (s) { poolNames[s.pool] = 1; });
    var distinct = [], seenItem = {};
    items.forEach(function (it) { if (!seenItem[it.item]) { seenItem[it.item] = 1; distinct.push({ item: it.item, capacity: Number(it.capacity) || 1 }); } });

    function poolItems(pool) {
      var list = items.filter(function (it) { return str(it.pool) === pool; });
      if (!list.length) list = distinct;
      return list.map(function (it) { return { item: it.item, capacity: Math.max(0, Number(it.capacity) || 1) }; });
    }

    var results = [], audit = [], step = 0, poolsOut = [];
    function log(o) { step++; o.step = step; audit.push(o); }
    function byEmail(a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; }

    Object.keys(poolNames).sort().forEach(function (pool) {
      var pItems = poolItems(pool);
      var cap = {}, order = [];
      pItems.forEach(function (it) { if (cap[it.item] == null) order.push(it.item); cap[it.item] = (cap[it.item] || 0) + it.capacity; });
      var openList = function () { return order.filter(function (i) { return cap[i] > 0; }); };
      var members = students.filter(function (s) { return s.pool === pool; }).sort(byEmail);
      var totalCap = order.reduce(function (n, i) { return n + cap[i]; }, 0);
      if (members.length > totalCap) checks.shortfall.push({ pool: pool, students: members.length, capacity: totalCap });

      function result(s, item, phase, status, note) {
        var rank = item && s.list.indexOf(item) >= 0 ? s.list.indexOf(item) + 1 : '';
        results.push({ email: s.email, key: s.key, period: s.period, pool: pool, label: s.label,
          item: item || '', rank: rank, phase: phase, status: status, note: note || '',
          choices: s.list.slice(), onRoster: s.onRoster, submitted: !!s.sub });
      }

      // Locked-in
      var rest = [];
      members.forEach(function (s) {
        var li = lockedIn[s.key] || lockedIn[s.email];
        if (li && cap[li] > 0) {
          log({ pool: pool, period: s.period, email: s.email, phase: 'Locked-in', orderPosition: '',
            choices: s.list, openBefore: openList(), result: li, note: 'Pre-assigned by teacher' });
          cap[li]--; result(s, li, 'Locked-in', 'Assigned');
        } else rest.push(s);
      });

      // Phase A
      var choosers = rest.filter(function (s) { return s.list.length; });
      var np = rest.filter(function (s) { return !s.list.length; });
      if (S.order === 'timestamp') {
        choosers.sort(function (a, b) { return ((a.timestamp || 0) - (b.timestamp || 0)) || byEmail(a, b); });
      } else {
        choosers = shuffle(choosers, rng(seed, 'A|' + pool));
      }
      var struck = [];
      choosers.forEach(function (s, i) {
        var before = openList();
        var got = null;
        for (var j = 0; j < s.list.length; j++) if (cap[s.list[j]] > 0) { got = s.list[j]; break; }
        if (got) {
          cap[got]--;
          log({ pool: pool, period: s.period, email: s.email, phase: 'Chooser', orderPosition: i + 1,
            choices: s.list, openBefore: before, result: got, note: 'Choice ' + (s.list.indexOf(got) + 1) });
          result(s, got, 'Chooser', 'Assigned');
        } else {
          log({ pool: pool, period: s.period, email: s.email, phase: 'Chooser', orderPosition: i + 1,
            choices: s.list, openBefore: before, result: 'Needs teacher', note: 'All ranked items taken' });
          struck.push({ s: s, pos: i + 1 });
        }
      });

      // Hand assignments change one student and nobody else's turn. Those made before the
      // fill ran apply here, so the item they take is reserved and the one they leave is
      // open to the follow-up round and the fill. Later ones apply after Phase C.
      var mine = {};
      members.forEach(function (s) { mine[s.key] = s; });
      var edits = handEdits.filter(function (e) { return mine[e.key]; });
      function resultIndex(key) {
        for (var i = 0; i < results.length; i++) if (results[i].key === key && results[i].pool === pool) return i;
        return -1;
      }
      function release(key) {
        var i = resultIndex(key);
        if (i < 0) return null;
        var old = results.splice(i, 1)[0];
        if (old.item) cap[old.item]++;
        return old;
      }
      function handLog(s, before, item, note) {
        var pos = '';
        struck.forEach(function (x) { if (x.s === s) pos = x.pos; });
        log({ pool: pool, period: s.period, email: s.email, phase: 'HandAssigned', orderPosition: pos,
          choices: s.list, openBefore: before, result: item, note: note });
      }
      var held = {};
      var early = edits.filter(function (e) { return !e.afterFill; });
      // Release everything first, so one hand move can take the item another one left.
      var released = early.map(function (e) { return release(e.key); });
      early.forEach(function (e, i) {
        var s = mine[e.key], old = released[i], before = openList();
        if (cap[e.item] > 0) {
          cap[e.item]--;
          handLog(s, before, e.item, 'Hand-assigned by teacher' + (old && old.item ? '; was ' + old.item : ''));
          result(s, e.item, 'HandAssigned', 'Assigned');
          held[s.key] = true;
        } else {
          handLog(s, before, '', 'Hand assignment not open: ' + e.item);
          if (old) { if (old.item) cap[old.item]--; results.push(old); }
        }
      });
      var pending = struck.filter(function (x) { return !held[x.s.key]; });
      np = np.filter(function (s) { return !held[s.key]; });

      // Phase B: a teacher assignment first, then the student's own follow-up pick.
      // A follow-up pick of No Preference moves the student into the Phase C fill.
      var unresolved = [];
      pending.forEach(function (x) {
        var want = ta[x.s.key] || ta[x.s.email];
        var fu = followUp[x.s.key] || followUp[x.s.email] || null;
        if (want && cap[want] > 0) {
          var before = openList();
          cap[want]--;
          log({ pool: pool, period: x.s.period, email: x.s.email, phase: 'TeacherAssigned', orderPosition: x.pos,
            choices: x.s.list, openBefore: before, result: want,
            note: 'Assigned by teacher' + (fu ? '; replaces the student’s follow-up pick' : '') });
          result(x.s, want, 'TeacherAssigned', 'Assigned');
          return;
        }
        if (want) {
          log({ pool: pool, period: x.s.period, email: x.s.email, phase: 'TeacherAssigned', orderPosition: x.pos,
            choices: x.s.list, openBefore: openList(), result: 'Needs teacher', note: 'Teacher pick no longer open: ' + want });
        }
        if (!fu) { unresolved.push(x); return; }
        var at = fu.at ? ' at ' + fu.at : '';
        if (!fu.item) {
          log({ pool: pool, period: x.s.period, email: x.s.email, phase: 'FollowUp', orderPosition: x.pos,
            choices: x.s.list, openBefore: openList(), result: 'No Preference',
            note: 'Follow-up pick: no preference' + at });
          x.s.fuNoPref = true;
          np.push(x.s); // joins the Phase C fill
          return;
        }
        if (cap[fu.item] > 0) {
          var openB = openList();
          cap[fu.item]--;
          log({ pool: pool, period: x.s.period, email: x.s.email, phase: 'FollowUp', orderPosition: x.pos,
            choices: x.s.list, openBefore: openB, result: fu.item, note: 'Follow-up pick' + at });
          result(x.s, fu.item, 'FollowUp', 'Assigned');
          return;
        }
        log({ pool: pool, period: x.s.period, email: x.s.email, phase: 'FollowUp', orderPosition: x.pos,
          choices: x.s.list, openBefore: openList(), result: 'Needs teacher',
          note: 'Follow-up pick no longer open: ' + fu.item });
        unresolved.push(x);
      });
      var openAfterB = openList();
      var overridden = !!overrides[pool];
      var blocked = unresolved.length > 0 && !overridden;

      // Phase C
      if (blocked) {
        unresolved.forEach(function (x) { result(x.s, '', 'Chooser', 'Needs teacher', 'All ranked items taken'); });
        np.forEach(function (s) { result(s, '', 'NoPreference', 'Waiting', 'Waiting for struck-out students'); });
      } else {
        var fill = np.map(function (s) { return { s: s, struck: false }; })
          .concat(unresolved.map(function (x) { return { s: x.s, struck: true }; }))
          .sort(function (a, b) { return byEmail(a.s, b.s); });
        if (unresolved.length) {
          log({ pool: pool, period: '', email: '', phase: 'Override', orderPosition: '', choices: [],
            openBefore: openAfterB, result: '', note: 'Override: ' + unresolved.length + ' struck-out student(s) moved into random fill' });
        }
        fill = shuffle(fill, rng(seed, 'C|' + pool));
        var pick = rng(seed, 'Cpick|' + pool);
        fill.forEach(function (f, i) {
          var open = openList();
          var note = f.struck ? 'Override fill (struck out)'
            : f.s.fuNoPref ? 'Follow-up pick: no preference'
            : (f.s.sub ? 'No preference listed' : 'No submission');
          if (!open.length) {
            log({ pool: pool, period: f.s.period, email: f.s.email, phase: 'NoPreference', orderPosition: i + 1,
              choices: f.s.list, openBefore: [], result: 'Needs teacher', note: 'No open items left' });
            result(f.s, '', 'NoPreference', 'Needs teacher', 'No open items left');
            return;
          }
          var got = open[Math.floor(pick() * open.length)];
          cap[got]--;
          log({ pool: pool, period: f.s.period, email: f.s.email, phase: 'NoPreference', orderPosition: i + 1,
            choices: f.s.list, openBefore: open, result: got, note: note });
          result(f.s, got, 'NoPreference', 'Assigned', note);
        });
      }

      edits.filter(function (e) { return e.afterFill; }).forEach(function (e) {
        var s = mine[e.key], before = openList();
        if (!(cap[e.item] > 0)) { handLog(s, before, '', 'Hand assignment not open: ' + e.item); return; }
        var old = release(e.key);
        cap[e.item]--;
        handLog(s, before, e.item, 'Hand-assigned by teacher' + (old && old.item ? '; was ' + old.item : ''));
        result(s, e.item, 'HandAssigned', 'Assigned');
      });

      poolsOut.push({ name: pool, students: members.length, capacity: totalCap, blocked: blocked,
        overridden: overridden, openAfterB: openAfterB, openNow: openList(),
        needsTeacher: unresolved.map(function (x) { return x.s.key; }),
        struckOut: struck.map(function (x) { return x.s.key; }),
        followUp: {
          total: struck.length,
          picked: struck.filter(function (x) { return !!(followUp[x.s.key] || followUp[x.s.email]); }).length,
          outstanding: unresolved.map(function (x) { return x.s.key; })
        } });
    });

    return {
      submissions: subs, students: students, results: results, audit: audit, pools: poolsOut,
      checks: checks, seed: seed
    };
  }

  // ---------- replay: one student's own path (phase 2 student page) ----------
  var NON_ITEM_RESULTS = { 'Needs teacher': 1, 'No Preference': 1, '': 1 };

  /** Audit entries carry `email`; engine-internal keys are used when there is no email. */
  function entryKey(r) { return normEmail(r.key || r.email); }

  function sortByStep(rows) {
    return rows.slice().sort(function (a, b) { return (Number(a.step) || 0) - (Number(b.step) || 0); });
  }

  /**
   * Replay one student's draft path from audit entries.
   *
   * audit: [{step, pool, phase, orderPosition, choices[], openBefore[], result, note, key}].
   * Other students are reported ONLY as pick numbers and phases: this function never
   * returns another student's name, email, label or choices. The student page shows
   * exactly what it returns, so keep it that way.
   */
  function buildStudentPath(audit, key) {
    var k = normEmail(key);
    var rows = sortByStep(audit || []);
    var mine = rows.filter(function (r) { return entryKey(r) === k; });
    if (!mine.length) return { found: false, steps: [], choices: [] };

    var pool = str(mine[0].pool);
    var inPool = rows.filter(function (r) { return str(r.pool) === pool; });

    // Who consumed each item, by step. Pick numbers and phases only.
    var consumers = {};
    inPool.forEach(function (r) {
      var item = str(r.result).trim();
      if (NON_ITEM_RESULTS[item]) return;
      (consumers[item] = consumers[item] || []).push({
        step: Number(r.step) || 0, pos: Number(r.orderPosition) || 0, phase: str(r.phase)
      });
    });
    /** The last claim on `item` before `beforeStep`, as a pick number or a phase. */
    function takenBy(item, beforeStep) {
      var best = null;
      (consumers[item] || []).forEach(function (c) {
        if (c.step < beforeStep && (!best || c.step > best.step)) best = c;
      });
      if (!best) return null;
      return { pick: best.phase === 'Chooser' && best.pos ? best.pos : null, phase: best.phase };
    }

    var firstStep = Number(mine[0].step) || 0;
    var choices = (mine[0].choices || []).map(function (c) { return str(c); });
    var position = Number(mine[0].orderPosition) || null;
    var got = '', gotPhase = '';
    mine.forEach(function (r) {
      var res = str(r.result).trim();
      if (!NON_ITEM_RESULTS[res]) { got = res; gotPhase = str(r.phase); }
    });
    var choseNoPreference = mine.some(function (r) { return str(r.result).trim() === 'No Preference'; });

    var steps = [];
    var gotIndex = choices.indexOf(got);
    var upto = gotIndex >= 0 ? gotIndex : choices.length;
    var byHand = gotPhase === 'HandAssigned';
    if (byHand) {
      // Only what was really taken on their own turn; then the teacher's assignment.
      var original = '';
      mine.forEach(function (r) {
        var res = str(r.result).trim();
        if (str(r.phase) === 'Chooser' && !NON_ITEM_RESULTS[res]) original = res;
      });
      var chose = mine.some(function (r) { return str(r.phase) === 'Chooser'; });
      upto = !chose ? 0 : original ? choices.indexOf(original) : choices.length;
    }
    for (var i = 0; i < upto; i++) {
      steps.push({ kind: 'taken', rank: i + 1, item: choices[i], by: takenBy(choices[i], firstStep) });
    }
    if (byHand) {
      steps.push({ kind: 'teacher', item: got });
    } else if (gotIndex >= 0) {
      steps.push({ kind: 'got', rank: gotIndex + 1, item: got });
    } else if (!choices.length) {
      steps.push({ kind: choseNoPreference ? 'followupNoPref' : 'nopref' });
      if (got) steps.push({ kind: 'fill', item: got });
    } else if (choseNoPreference) {
      steps.push({ kind: 'followupNoPref' });
      if (got) steps.push({ kind: 'fill', item: got });
    } else if (got) {
      steps.push({ kind: gotPhase === 'FollowUp' ? 'followup' : gotPhase === 'TeacherAssigned' ? 'teacher' : 'fill', item: got });
    } else {
      steps.push({ kind: 'struck' });
    }

    return {
      found: true, pool: pool, position: position, choices: choices,
      item: got, rank: gotIndex >= 0 ? gotIndex + 1 : '', phase: gotPhase,
      struckOut: !got && choices.length > 0 && !choseNoPreference,
      noPreference: !choices.length || choseNoPreference,
      steps: steps
    };
  }

  // ---------- replay: the projector reveal sequence ----------
  /**
   * Ordered reveal sequence for one pool, from audit entries + {key: label}.
   * act1 = the draft itself (locked-in, choosers, struck-out beats).
   * act2 = the follow-up round and the No Preference fill.
   * Labels only: emails never appear in the output.
   */
  function buildShowSequence(audit, labelByKey, pool) {
    var rows = sortByStep((audit || []).filter(function (r) {
      return !pool || str(r.pool) === str(pool);
    }));
    var labels = labelByKey || {};
    var act1 = [], resolutions = [], fills = [];
    var placed = {}; // key -> the entry that shows that student's item
    rows.forEach(function (r) {
      var phase = str(r.phase), res = str(r.result).trim();
      if (phase === 'Event' || phase === 'Override') return;
      var choices = (r.choices || []).map(function (c) { return str(c); });
      var rank = res && choices.indexOf(res) >= 0 ? choices.indexOf(res) + 1 : '';
      var e = {
        pos: Number(r.orderPosition) || null,
        label: labels[entryKey(r)] || '(unknown student)',
        item: NON_ITEM_RESULTS[res] ? '' : res,
        rank: rank, choiceCount: choices.length, kind: ''
      };
      if (phase === 'HandAssigned') {
        if (!e.item) return;
        var shown = placed[entryKey(r)];
        // Already on the board: show the new item in the same row. Otherwise a teacher row.
        if (shown) { shown.item = e.item; shown.rank = e.rank; }
        else { e.kind = 'teacher'; resolutions.push(e); placed[entryKey(r)] = e; }
        return;
      }
      if (e.item) placed[entryKey(r)] = e;
      if (phase === 'Locked-in') { e.kind = 'lockedin'; act1.push(e); }
      else if (phase === 'Chooser') { e.kind = e.item ? 'pick' : 'struck'; act1.push(e); }
      else if (phase === 'TeacherAssigned') { if (e.item) { e.kind = 'teacher'; resolutions.push(e); } }
      else if (phase === 'FollowUp') { if (e.item) { e.kind = 'followup'; resolutions.push(e); } }
      else if (phase === 'NoPreference') { if (e.item) { e.kind = 'fill'; fills.push(e); } }
    });
    return { act1: act1, act2: resolutions.concat(fills) };
  }

  return {
    DEFAULT_SENTINEL: DEFAULT_SENTINEL, MAX_CHOICES: MAX_CHOICES,
    rng: rng, shuffle: shuffle, newSeed: newSeed,
    normEmail: normEmail, normPeriod: normPeriod, cleanName: cleanName, canon: canon,
    normalizeChoices: normalizeChoices, itemIndex: itemIndex, toMs: toMs,
    buildLabels: buildLabels, parseTable: parseTable, detectHeaderRow: detectHeaderRow,
    guessRosterMap: guessRosterMap, buildRoster: buildRoster,
    guessFieldMap: guessFieldMap, detectSentinel: detectSentinel, mapSourceRows: mapSourceRows,
    screenSubmissions: screenSubmissions, normFollowUp: normFollowUp, runDraft: runDraft,
    buildStudentPath: buildStudentPath, buildShowSequence: buildShowSequence
  };
})();

if (typeof module !== 'undefined') module.exports = Engine;
