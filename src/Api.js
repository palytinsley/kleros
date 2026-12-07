/**
 * google.script.run endpoints for the teacher dashboard. Every api_* checks the
 * teacher allowlist. Return values are plain JSON (no Date objects).
 * Never Logger.log student names or emails.
 */

// ---------- bootstrap / drafts ----------
function api_bootstrap() {
  assertTeacher_();
  return {
    mode: klerosMode_(), user: currentEmail_(),
    drafts: listDrafts_().map(function (d) { return { id: d.id, name: d.name, status: d.status, createdAt: d.createdAt }; })
  };
}

function api_getDraft(id) {
  assertTeacher_();
  var d = getDraft_(id);
  var roster = readDraftRows_('Roster', id);
  var items = readDraftRows_('Items', id);
  var periods = {};
  roster.forEach(function (r) { periods[r.Period] = (periods[r.Period] || 0) + 1; });
  var distinct = [], seen = {};
  items.forEach(function (r) { if (!seen[r.Item]) { seen[r.Item] = 1; distinct.push({ item: String(r.Item), capacity: Number(r.Capacity) || 1 }); } });
  d.rosterCount = roster.length;
  d.rosterPeriods = periods;
  d.rosterSource = roster.length ? String(roster[0].Source) : '';
  d.items = distinct;
  return d;
}

/** Create (no id) or patch a draft. patch.settings is merged. */
function api_saveDraft(id, patch) {
  assertTeacher_();
  var d = id ? getDraft_(id) : {
    id: 'D' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 4),
    status: 'Setup', createdAt: new Date().toISOString(), fieldMap: {}, settings: defaultSettings_(), seed: ''
  };
  if (d.status === 'Locked' && !patch.allowLocked) throw new Error('This draft is locked. Unlock it first.');
  ['name', 'sourceSheetId', 'sourceTab', 'fieldMap'].forEach(function (k) { if (patch[k] !== undefined) d[k] = patch[k]; });
  if (patch.settings) for (var k in patch.settings) d.settings[k] = patch.settings[k];
  if (!d.seed) d.seed = Engine.newSeed();
  saveDraft_(d);
  return api_getDraft(d.id);
}

function defaultSettings_() {
  return { order: 'random', cutoffOn: false, cutoff: '', sentinel: Engine.DEFAULT_SENTINEL, poolScope: 'period',
    showRank: false, revealMode: 'one', rosterMode: 'roster', teacherAssignments: {}, overridePools: {}, lockedIn: {},
    followUpPicks: {}, handEdits: [], countdownSeconds: 5, revealSeconds: 4, finalCountdownSeconds: 3, studentUrl: '' };
}

// ---------- step 2/3: source + field mapping ----------
function api_listTabs(sheetIdOrUrl) {
  assertTeacher_();
  var id = sheetIdFrom_(sheetIdOrUrl);
  var ss = SpreadsheetApp.openById(id);
  var formUrl = '';
  try { formUrl = ss.getFormUrl() || ''; } catch (e) { formUrl = ''; }
  return { id: id, name: ss.getName(), tabs: ss.getSheets().map(function (s) { return s.getName(); }), formUrl: formUrl };
}

function readSource_(sheetId, tab) {
  var sh = SpreadsheetApp.openById(sheetId).getSheetByName(tab);
  if (!sh) throw new Error('Tab not found in source sheet: ' + tab);
  var vals = sh.getDataRange().getValues(); // read-only
  return { header: (vals[0] || []).map(String), rows: vals.slice(1) };
}

function api_readSourceHeader(sheetId, tab) {
  assertTeacher_();
  var src = readSource_(sheetIdFrom_(sheetId), tab);
  var guess = Engine.guessFieldMap(src.header);
  return { header: src.header, guess: guess, sentinel: Engine.detectSentinel(src.header, src.rows, guess), rowCount: src.rows.length };
}

/** Dev only: a synthetic response sheet built from KLEROS_FIXTURES. Reused once created. */
function api_fixtureSource() {
  assertTeacher_();
  if (klerosMode_() !== 'fixture') throw new Error('Fixture source is only available in fixture mode.');
  var p = props_(), id = p.getProperty('FIXTURE_SOURCE_SHEET_ID'), ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('Kleros Fixture Responses (synthetic)');
    var sh = ss.getSheets()[0].setName('Form Responses 1');
    var F = KLEROS_FIXTURES;
    var rows = F.responses.map(function (r) { var c = r.slice(); c[0] = new Date(c[0]); return c; });
    sh.getRange(1, 1, 1, F.responseHeader.length).setValues([F.responseHeader]);
    sh.getRange(2, 1, rows.length, F.responseHeader.length).setValues(rows);
    p.setProperty('FIXTURE_SOURCE_SHEET_ID', ss.getId());
  }
  return { id: ss.getId(), tab: 'Form Responses 1' };
}

// ---------- step 4: roster ----------
function api_parseRoster(text) {
  assertTeacher_();
  var rows = Engine.parseTable(text);
  if (!rows.length) throw new Error('Nothing to import: the pasted text or file is empty.');
  var hr = Engine.detectHeaderRow(rows);
  var width = rows.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
  return { headerRow: hr, header: rows[hr], guess: Engine.guessRosterMap(rows[hr]),
    preview: rows.slice(hr + 1, hr + 6), total: rows.length - hr - 1, width: width };
}

/**
 * opts: {map, headerRow, constPeriod, mode:'replace'|'append', source:'Schoology'|'Manual'}
 */
function api_saveRoster(id, text, opts) {
  assertTeacher_();
  var rows = Engine.parseTable(text);
  var roster = Engine.buildRoster(rows, opts.headerRow, opts.map, opts.constPeriod || '');
  if (!roster.length) throw new Error('No students found with that column mapping.');
  var noPeriod = roster.filter(function (r) { return !r.period; }).length;
  if (noPeriod) throw new Error(noPeriod + ' rows have no period. Map a period column or type a period for this import.');
  var existing = opts.mode === 'append' ? readDraftRows_('Roster', id) : [];
  var byKey = {};
  existing.forEach(function (r) { byKey[(r.Email || (r.FirstName + ' ' + r.LastName)).toString().toLowerCase()] = r; });
  roster.forEach(function (r) {
    byKey[(r.email || (r.first + ' ' + r.last)).toLowerCase()] = { Email: r.email, FirstName: r.first, LastName: r.last,
      Period: r.period, Source: opts.source || 'Manual' };
  });
  var out = Object.keys(byKey).map(function (k) { return byKey[k]; });
  replaceDraftRows_('Roster', id, out);
  var d = getDraft_(id); d.settings.rosterMode = 'roster'; saveDraft_(d);
  return api_getDraft(id);
}

function api_useSubmissionsOnly(id) {
  assertTeacher_();
  replaceDraftRows_('Roster', id, []);
  var d = getDraft_(id); d.settings.rosterMode = 'submissions'; saveDraft_(d);
  return api_getDraft(id);
}

function api_fixtureRosterText() { assertTeacher_(); return KLEROS_FIXTURES.schoologyCsv; }

// ---------- step 5: items ----------
function api_loadItemsFromForm(formUrlOrId, sentinel) {
  assertTeacher_();
  var s = String(formUrlOrId || '').trim();
  var form = /^https?:/.test(s) ? FormApp.openByUrl(s) : FormApp.openById(s);
  var out = [], seen = {}, sent = Engine.canon(sentinel || Engine.DEFAULT_SENTINEL);
  form.getItems().forEach(function (it) {
    var t = it.getType(), choices = null;
    if (t === FormApp.ItemType.LIST) choices = it.asListItem().getChoices();
    else if (t === FormApp.ItemType.MULTIPLE_CHOICE) choices = it.asMultipleChoiceItem().getChoices();
    if (!choices || !/choice|rank|pick|prefer/i.test(it.getTitle())) return;
    choices.forEach(function (c) {
      var v = c.getValue();
      if (Engine.canon(v) === sent || seen[v]) return;
      seen[v] = 1; out.push(v);
    });
  });
  if (!out.length) throw new Error('No dropdown choices found on that Form (looked for questions with "choice" in the title).');
  return out;
}

function api_loadItemsFromRange(sheetIdOrUrl, a1) {
  assertTeacher_();
  var vals = SpreadsheetApp.openById(sheetIdFrom_(sheetIdOrUrl)).getRange(a1).getValues();
  var out = [];
  vals.forEach(function (r) { var v = String(r[0] || '').trim(); if (v && out.indexOf(v) < 0) out.push(v); });
  return out;
}

function api_fixtureItems() { assertTeacher_(); return KLEROS_FIXTURES.items; }

/** items: [{item, capacity}]. Per-period scope writes one row per item per period. */
function api_saveItems(id, items, poolScope) {
  assertTeacher_();
  var d = getDraft_(id);
  var clean = [], seen = {};
  items.forEach(function (it) {
    var name = String(it.item || '').trim();
    if (!name || seen[name]) return;
    if (Engine.canon(name) === Engine.canon(d.settings.sentinel)) return;
    seen[name] = 1; clean.push({ item: name, capacity: Math.max(1, Math.floor(Number(it.capacity) || 1)) });
  });
  if (!clean.length) throw new Error('Add at least one item.');
  var rows = [];
  if (poolScope === 'shared') {
    clean.forEach(function (it) { rows.push({ Item: it.item, Capacity: it.capacity, Pool: 'Shared', Tags: '' }); });
  } else {
    var periods = periodsForDraft_(d);
    if (!periods.length) throw new Error('No periods yet. Import a roster (or map the source period column) first.');
    periods.forEach(function (p) {
      clean.forEach(function (it) { rows.push({ Item: it.item, Capacity: it.capacity, Pool: p, Tags: '' }); });
    });
  }
  replaceDraftRows_('Items', id, rows);
  d.settings.poolScope = poolScope === 'shared' ? 'shared' : 'period';
  saveDraft_(d);
  return api_getDraft(id);
}

function periodsForDraft_(d) {
  var p = {};
  readDraftRows_('Roster', d.id).forEach(function (r) { if (r.Period) p[r.Period] = 1; });
  if (!Object.keys(p).length && d.sourceSheetId && d.sourceTab) {
    var src = readSource_(d.sourceSheetId, d.sourceTab);
    Engine.mapSourceRows(src.header, src.rows, d.fieldMap).forEach(function (s) { if (s.period) p[s.period] = 1; });
  }
  return Object.keys(p).sort();
}

// ---------- engine run ----------
function cutoffMs_(settings) {
  if (!settings.cutoffOn || !settings.cutoff) return null;
  var d = Utilities.parseDate(String(settings.cutoff).slice(0, 16), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm");
  return d.getTime();
}

function buildInput_(d) {
  if (!d.sourceSheetId || !d.sourceTab) throw new Error('Pick a source sheet first (setup step 2).');
  var src = readSource_(d.sourceSheetId, d.sourceTab);
  var subs = Engine.mapSourceRows(src.header, src.rows, d.fieldMap);
  var roster = d.settings.rosterMode === 'submissions' ? [] : readDraftRows_('Roster', d.id).map(function (r) {
    return { email: String(r.Email || ''), first: String(r.FirstName || ''), last: String(r.LastName || ''), period: String(r.Period || '') };
  });
  var items = readDraftRows_('Items', d.id).map(function (r) {
    return { item: String(r.Item), capacity: Number(r.Capacity) || 1, pool: String(r.Pool) };
  });
  if (!items.length) throw new Error('No items yet (setup step 5).');
  var s = d.settings;
  return { roster: roster, submissions: subs, items: items, settings: {
    seed: d.seed, order: s.order, cutoffMs: cutoffMs_(s), sentinel: s.sentinel, poolScope: s.poolScope,
    teacherAssignments: s.teacherAssignments || {}, overridePools: s.overridePools || {}, lockedIn: s.lockedIn || {},
    followUpPicks: s.followUpPicks || {}, handEdits: s.handEdits || [] } };
}

function writeSubmissions_(d, out) {
  var fmt = function (ms) { return ms == null ? '' : new Date(ms); };
  replaceDraftRows_('Submissions', d.id, out.submissions.map(function (r) {
    var o = { Email: r.email || r.rawEmail, Timestamp: fmt(r.timestamp), Period: r.period,
      Included: r.included, ExcludeReason: r.excludeReason };
    for (var i = 0; i < 5; i++) o['Choice' + (i + 1)] = r.choices[i] || '';
    return o;
  }));
}

function viewModel_(d, out) {
  var c = out.checks;
  var who = function (s) { return s.label + ' (' + s.period + ')'; };
  var pools = out.pools.map(function (p) {
    var rows = out.results.filter(function (r) { return r.pool === p.name; })
      .sort(function (a, b) { return a.label < b.label ? -1 : 1; });
    return {
      name: p.name, students: p.students, capacity: p.capacity, blocked: p.blocked, overridden: p.overridden,
      openAfterB: p.openAfterB, openNow: p.openNow,
      rows: rows.map(function (r) {
        return { email: r.email, key: r.key, label: r.label, item: r.item, rank: r.rank, phase: r.phase,
          status: r.status, note: r.note, choices: r.choices, assigned: (d.settings.teacherAssignments || {})[r.key] || '' };
      }),
      needsTeacher: rows.filter(function (r) { return r.phase === 'Chooser' && r.status === 'Needs teacher' ||
        r.phase === 'TeacherAssigned'; }).map(function (r) {
        return { key: r.key, label: r.label, choices: r.choices, item: r.item, status: r.status };
      }),
      // Follow-up round for the dashboard: labels only (picks show on the projector board).
      followUp: followUpPanel_(out, p)
    };
  });
  var included = out.submissions.filter(function (s) { return s.included; }).length;
  return {
    draft: { id: d.id, name: d.name, status: d.status, seed: d.seed, settings: d.settings },
    pools: pools,
    totals: { submissions: out.submissions.length, included: included, students: out.students.length,
      assigned: out.results.filter(function (r) { return r.status === 'Assigned'; }).length,
      needsTeacher: out.results.filter(function (r) { return r.status === 'Needs teacher'; }).length,
      waiting: out.results.filter(function (r) { return r.status === 'Waiting'; }).length },
    checks: {
      afterCutoff: c.afterCutoff.length,
      duplicates: c.duplicates, noEmail: c.noEmail,
      notOnRoster: c.notOnRoster.map(who),
      nonSubmitters: c.nonSubmitters.map(who),
      emptyLists: c.emptyLists.map(who),
      repeats: c.repeats.map(function (x) { return who(x.s); }),
      unknownItems: Object.keys(c.unknownItems).map(function (k) { return k + ' ×' + c.unknownItems[k]; }),
      periodMismatch: c.periodMismatch.map(function (x) { return who(x.s) + ', form said ' + x.said; }),
      shortfall: c.shortfall.map(function (x) { return x.pool + ': ' + x.students + ' students, ' + x.capacity + ' slots'; })
    }
  };
}

function runAndView_(id) {
  var d = getDraft_(id);
  if (d.status === 'Locked') return lockedView_(d);
  var out = Engine.runDraft(buildInput_(d));
  writeSubmissions_(d, out);
  if (d.status !== 'Previewed') { d.status = 'Previewed'; saveDraft_(d); }
  return viewModel_(d, out);
}

function api_preview(id) { assertTeacher_(); return runAndView_(id); }

function api_assign(id, key, item) {
  assertTeacher_();
  var d = getDraft_(id);
  if (d.status === 'Locked') throw new Error('Draft is locked.');
  d.settings.teacherAssignments = d.settings.teacherAssignments || {};
  if (item) d.settings.teacherAssignments[key] = item; else delete d.settings.teacherAssignments[key];
  saveDraft_(d);
  return runAndView_(id);
}

/**
 * Give one student a different open item, from the roster table. Nobody else's item
 * changes. Takes the script lock so it cannot collide with a student's follow-up pick.
 */
function api_handAssign(id, key, item) {
  assertTeacher_();
  return withLock_(function () {
    var d = getDraft_(id);
    if (d.status === 'Locked') throw new Error('Draft is locked.');
    var out = Engine.runDraft(buildInput_(d));
    var me = out.results.filter(function (r) { return r.key === key; })[0];
    if (!me) throw new Error('That student is not in this draft.');
    if (me.item === item) return runAndView_(id);
    var p = out.pools.filter(function (x) { return x.name === me.pool; })[0];
    if (p.openNow.indexOf(item) < 0) throw new Error(item + ' is no longer open. Refresh and pick another.');
    // While the pool is blocked the fill has not run yet, so the edit reserves its item.
    var afterFill = !p.blocked;
    var edits = d.settings.handEdits || [];
    if (!afterFill) edits = edits.filter(function (e) { return e.key !== key; });
    edits.push({ key: key, item: item, afterFill: afterFill });
    d.settings.handEdits = edits;
    saveDraft_(d);
    logEvent_(id, 'Hand assignment: ' + (me.item ? me.item + ' -> ' : '') + item, me.pool);
    return runAndView_(id);
  });
}

function api_override(id, pool) {
  assertTeacher_();
  var d = getDraft_(id);
  if (d.status === 'Locked') throw new Error('Draft is locked.');
  d.settings.overridePools = d.settings.overridePools || {};
  d.settings.overridePools[pool] = true;
  saveDraft_(d);
  logEvent_(id, 'Override: fill now (struck-out students join random fill)', pool);
  return runAndView_(id);
}

function api_reroll(id) {
  assertTeacher_();
  var d = getDraft_(id);
  if (d.status === 'Locked') throw new Error('Draft is locked.');
  var old = d.seed;
  var picks = Object.keys(d.settings.followUpPicks || {}).length;
  d.seed = Engine.newSeed();
  d.settings.teacherAssignments = {};
  d.settings.overridePools = {};
  d.settings.handEdits = [];
  d.settings.revealedPools = {};
  // A new seed redraws the whole order, so who struck out changes: follow-up picks
  // made against the old order no longer mean anything.
  d.settings.followUpPicks = {};
  saveDraft_(d);
  logEvent_(id, 'Re-roll: seed ' + old + ' -> ' + d.seed + '; teacher picks, hand changes and overrides cleared' +
    (picks ? '; ' + picks + ' follow-up pick(s) cleared' : ''));
  return runAndView_(id);
}

// ---------- lock ----------
function api_lock(id, acceptNeedsTeacher) {
  assertTeacher_();
  return withLock_(function () {
    var d = getDraft_(id);
    if (d.status === 'Locked') return lockedView_(d);
    var out = Engine.runDraft(buildInput_(d));
    var waiting = out.results.filter(function (r) { return r.status === 'Waiting'; }).length;
    if (waiting) throw new Error(waiting + ' students are waiting on struck-out students. Assign them or use Override first.');
    var nt = out.results.filter(function (r) { return r.status === 'Needs teacher'; }).length;
    if (nt && !acceptNeedsTeacher) throw new Error('NEEDS_TEACHER:' + nt);
    writeSubmissions_(d, out);
    replaceDraftRows_('Results', id, out.results.map(function (r) {
      return { Email: r.email, Period: r.period, Label: r.label, Item: r.item, RankReceived: r.rank,
        Phase: r.phase, Status: r.status };
    }));
    replaceDraftRows_('AuditLog', id, out.audit.map(function (a) {
      return { Step: a.step, Period: a.pool || a.period, Email: a.email, Phase: a.phase, OrderPosition: a.orderPosition,
        ChoicesJSON: JSON.stringify(a.choices || []), OpenItemsBeforeJSON: JSON.stringify(a.openBefore || []),
        Result: a.result, Note: a.note };
    }), function keepLiveRows(r) { return r.Phase === 'Event' || r.Phase === 'FollowUpPick'; });
    d.status = 'Locked';
    d.settings.lockedAt = new Date().toISOString();
    saveDraft_(d);
    logEvent_(id, 'Locked with seed ' + d.seed + ' (' + out.results.length + ' results)');
    return lockedView_(d);
  });
}

function api_unlock(id) {
  assertTeacher_();
  var d = getDraft_(id);
  d.status = 'Previewed';
  saveDraft_(d);
  replaceDraftRows_('Results', id, []);
  logEvent_(id, 'Unlocked; Results cleared');
  return runAndView_(id);
}

function lockedView_(d) {
  var rows = readDraftRows_('Results', d.id).map(function (r) {
    return { label: String(r.Label), period: String(r.Period), item: String(r.Item), rank: r.RankReceived,
      phase: String(r.Phase), status: String(r.Status) };
  }).sort(function (a, b) { return a.period < b.period ? -1 : a.period > b.period ? 1 : (a.label < b.label ? -1 : 1); });
  return {
    locked: true,
    draft: { id: d.id, name: d.name, status: d.status, seed: d.seed, settings: d.settings },
    rows: rows,
    copyText: rows.map(function (r) { return [r.label, r.period, r.item || r.status].join('\t'); }).join('\n')
  };
}

// ---------- presentation mode (teacher) ----------
/**
 * The reveal reads a draft that was already computed: a Locked draft from the
 * Results + AuditLog tables, an unlocked one from a deterministic re-run of the
 * same seed and inputs. Nothing here writes, re-rolls or changes a draft.
 */
var REPLAY_PHASES_ = { 'Locked-in': 1, Chooser: 1, TeacherAssigned: 1, FollowUp: 1, NoPreference: 1, HandAssigned: 1 };

function labelMap_(results) {
  var m = {};
  results.forEach(function (r) {
    if (r.email) m[String(r.email).toLowerCase()] = r.label;
    if (r.key) m[String(r.key).toLowerCase()] = r.label;
  });
  return m;
}

function followUpPanel_(out, p) {
  var labels = labelMap_(out.results);
  var fu = p.followUp || { total: 0, picked: 0, outstanding: [] };
  var out_ = {};
  (fu.outstanding || []).forEach(function (k) { out_[k] = 1; });
  function lab(k) { return labels[String(k).toLowerCase()] || '(student)'; }
  return {
    total: fu.total, picked: fu.picked,
    outstanding: (fu.outstanding || []).map(lab).sort(),
    done: (p.struckOut || []).filter(function (k) { return !out_[k]; }).map(lab).sort()
  };
}

/** Normalized audit entries the Engine replay builders understand. */
function auditEntries_(rows) {
  function parse(s) { try { return s ? JSON.parse(s) : []; } catch (e) { return []; } }
  return rows.filter(function (r) { return REPLAY_PHASES_[String(r.Phase)]; }).map(function (r) {
    return { step: Number(r.Step) || 0, pool: String(r.Period || ''), email: String(r.Email || ''),
      phase: String(r.Phase || ''), orderPosition: r.OrderPosition, result: String(r.Result || ''),
      choices: parse(r.ChoicesJSON), openBefore: parse(r.OpenItemsBeforeJSON), note: String(r.Note || '') };
  });
}

/** {audit, results, pools, labels} for a draft, from storage when locked. */
function replaySource_(d) {
  if (d.status === 'Locked') {
    var results = readDraftRows_('Results', d.id).map(function (r) {
      return { email: String(r.Email || ''), key: String(r.Email || ''), period: String(r.Period || ''),
        label: String(r.Label || ''), item: String(r.Item || ''), rank: r.RankReceived,
        phase: String(r.Phase || ''), status: String(r.Status || ''), pool: '', note: '', choices: [] };
    });
    var audit = auditEntries_(readDraftRows_('AuditLog', d.id));
    var pools = {};
    audit.forEach(function (a) { pools[a.pool] = 1; });
    results.forEach(function (r) { r.pool = pools[r.period] ? r.period : (Object.keys(pools)[0] || r.period); });
    return { locked: true, audit: audit, results: results, pools: Object.keys(pools).sort(), out: null };
  }
  var out = Engine.runDraft(buildInput_(d)); // deterministic; writes nothing
  return { locked: false, audit: out.audit, results: out.results,
    pools: out.pools.map(function (p) { return p.name; }), out: out };
}

/** Items in a pool that no student holds. */
function unpickedItems_(d, pool, results) {
  var rows = readDraftRows_('Items', d.id);
  var mine = rows.filter(function (r) { return String(r.Pool) === pool; });
  var taken = {}, out = [];
  results.forEach(function (r) { if (r.item) taken[r.item] = 1; });
  (mine.length ? mine : rows).forEach(function (r) {
    var item = String(r.Item);
    if (!taken[item] && out.indexOf(item) < 0) out.push(item);
  });
  return out;
}

function studentUrl_(d) {
  var manual = String((d && d.settings && d.settings.studentUrl) || props_().getProperty('KLEROS_WEBAPP_URL') || '').trim();
  if (manual) return manual + (manual.indexOf('?') >= 0 ? '&' : '?') + 'page=me';
  var base = '';
  try { base = ScriptApp.getService().getUrl() || ''; } catch (e) { base = ''; }
  return base ? base + '?page=me' : '';
}

/** Ordered reveal data for one pool. Labels only: no emails leave the server. */
function api_showData(id, pool) {
  assertTeacher_();
  var d = getDraft_(id);
  var src = replaySource_(d);
  var name = pool && src.pools.indexOf(pool) >= 0 ? pool : src.pools[0] || '';
  var seq = Engine.buildShowSequence(src.audit, labelMap_(src.results), name);
  var p = src.out ? src.out.pools.filter(function (x) { return x.name === name; })[0] : null;
  var inPool = src.results.filter(function (r) { return (r.pool || r.period) === name; });
  var s = d.settings || {};
  return {
    draft: { id: d.id, name: d.name, status: d.status, seed: d.seed },
    pool: name, pools: src.pools, act1: seq.act1, act2: seq.act2,
    totals: { students: inPool.length,
      assigned: inPool.filter(function (r) { return r.status === 'Assigned'; }).length },
    followUp: p ? followUpPanel_(src.out, p) : { total: 0, picked: 0, outstanding: [], done: [] },
    blocked: p ? p.blocked : false, overridden: p ? p.overridden : false,
    locked: !!src.locked,
    finalRevealed: !!(s.revealedPools || {})[name] && !(p && p.blocked),
    // Only once the fill has run: before that the list would still be changing.
    unpicked: p && p.blocked ? [] : unpickedItems_(d, name, inPool),
    settings: { showRank: !!s.showRank, countdownSeconds: Number(s.countdownSeconds) || 5,
      revealSeconds: Number(s.revealSeconds) || 4, finalCountdownSeconds: Number(s.finalCountdownSeconds) || 3 },
    studentUrl: studentUrl_(d)
  };
}

/**
 * Live follow-up status for the projector board. Labels only, never an email.
 * `picks` holds follow-up picks and teacher assignments, so the room can see what is
 * taken. Random surprise-me fills are never included: they wait for the final fill.
 */
function api_followUpStatus(id, pool) {
  assertTeacher_();
  var d = getDraft_(id);
  if (d.status === 'Locked') return { total: 0, picked: 0, outstanding: [], done: [], ready: true, locked: true };
  var out = Engine.runDraft(buildInput_(d));
  var p = out.pools.filter(function (x) { return x.name === pool; })[0];
  if (!p) throw new Error('No pool named ' + pool);
  var panel = followUpPanel_(out, p);
  panel.picks = Engine.buildShowSequence(out.audit, labelMap_(out.results), pool).act2
    .filter(function (e) { return e.kind === 'followup' || e.kind === 'teacher'; })
    .map(function (e) { return { pos: e.pos, label: e.label, item: e.item, kind: e.kind }; });
  panel.ready = !p.blocked;
  panel.locked = false;
  return panel;
}

/**
 * Gate for the final fill show. Outstanding struck-out students block it, exactly
 * as Phase B does today: assign them or use Override: fill now.
 */
function api_finalFill(id, pool) {
  assertTeacher_();
  var d = getDraft_(id);
  var out = Engine.runDraft(buildInput_(d));
  var p = out.pools.filter(function (x) { return x.name === pool; })[0];
  if (!p) throw new Error('No pool named ' + pool);
  if (p.blocked) {
    return { ok: false, outstanding: followUpPanel_(out, p).outstanding };
  }
  // Remembered, so a reload can go straight back to the final board.
  d.settings.revealedPools = d.settings.revealedPools || {};
  d.settings.revealedPools[pool] = true;
  saveDraft_(d);
  logEvent_(id, 'Final fill revealed on the projector', pool);
  return { ok: true, show: api_showData(id, pool) };
}

// ---------- student page (no allowlist; each student sees only their own row) ----------
/** Fixture mode only: lets Ken test the three student states with fake students. */
function api_studentFixtureList() {
  if (klerosMode_() !== 'fixture') throw new Error('Not available.');
  var d = latestLiveDraft_();
  if (!d) return { students: [] };
  var out = Engine.runDraft(buildInput_(d));
  var seen = {}, list = [];
  out.results.forEach(function (r) {
    if (!r.email || seen[r.email]) return;
    seen[r.email] = 1;
    list.push({ email: r.email, label: r.label + ' · ' + r.period + ' · ' +
      (r.item ? 'assigned' : r.status === 'Waiting' ? 'waiting' : 'struck out') });
  });
  list.sort(function (a, b) { return a.label < b.label ? -1 : 1; });
  return { draft: d.name, students: list };
}

function latestLiveDraft_() {
  return listDrafts_().filter(function (d) { return d.status !== 'Setup'; })[0] || null;
}

/** The newest non-Setup draft this student belongs to. */
function studentDraft_(email) {
  var drafts = listDrafts_().filter(function (d) { return d.status !== 'Setup'; });
  if (!drafts.length) return null;
  var roster = readTable_('Roster'), subs = readTable_('Submissions');
  function hasIn(rows, id) {
    return rows.some(function (r) {
      return String(r.DraftID) === String(id) && String(r.Email || '').trim().toLowerCase() === email;
    });
  }
  for (var i = 0; i < drafts.length; i++) {
    if (hasIn(roster, drafts[i].id) || hasIn(subs, drafts[i].id)) return drafts[i];
  }
  return null;
}

function studentEmail_(viewAs) {
  if (viewAs && klerosMode_() === 'fixture') return String(viewAs).trim().toLowerCase();
  return currentEmail_();
}

/**
 * One student's own state: their path, their item, or the follow-up pick prompt.
 * Other students appear only as pick numbers (see Engine.buildStudentPath).
 */
function api_studentState(viewAs) {
  var email = studentEmail_(viewAs);
  var base = { mode: klerosMode_(), viewAs: viewAs && klerosMode_() === 'fixture' ? email : '' };
  if (!email) return mix_(base, { state: 'unknown' });
  var d = studentDraft_(email);
  if (!d) return mix_(base, { state: 'notInDraft' });

  var src = replaySource_(d);
  var me = src.results.filter(function (r) { return String(r.email || '').toLowerCase() === email; })[0];
  if (!me) return mix_(base, { state: 'notInDraft' });
  var path = Engine.buildStudentPath(src.audit, email);
  var poolName = me.pool || me.period;
  var p = src.out ? src.out.pools.filter(function (x) { return x.name === poolName; })[0] : null;

  var state = me.item ? 'assigned'
    : (me.phase === 'Chooser' && me.status === 'Needs teacher') ? 'choose'
    : me.status === 'Waiting' ? 'waiting'
    : 'needsTeacher';
  var r = mix_(base, {
    state: state, draftName: d.name, label: me.label, period: me.period,
    item: me.item, rank: me.rank, phase: me.phase, status: me.status,
    locked: d.status === 'Locked', path: path, choices: path.choices || me.choices || []
  });
  if (state === 'choose') {
    r.draftId = d.id;
    r.open = p ? p.openNow.slice() : [];
    r.sentinel = (d.settings && d.settings.sentinel) || Engine.DEFAULT_SENTINEL;
  }
  return r;
}

function mix_(a, b) { var o = {}; for (var k in a) o[k] = a[k]; for (var j in b) o[j] = b[j]; return o; }

/**
 * A struck-out student's follow-up pick: first come, first served. The whole check
 * and write runs inside the script lock, so two students cannot take one slot.
 * An empty item (or the sentinel) means No Preference: they join the Phase C fill.
 */
function api_studentPick(draftId, item, viewAs) {
  var email = studentEmail_(viewAs);
  if (!email) throw new Error('We could not tell who you are. Sign in with your school account.');
  return withLock_(function () {
    var d = getDraft_(draftId);
    if (d.status === 'Locked') throw new Error('CLOSED:This draft is already final. Ask your teacher.');
    var out = Engine.runDraft(buildInput_(d));
    var me = out.results.filter(function (r) { return String(r.email || '').toLowerCase() === email; })[0];
    if (!me) throw new Error('CLOSED:You are not part of this draft.');
    if (!(me.phase === 'Chooser' && me.status === 'Needs teacher')) {
      throw new Error('CLOSED:Your pick is already in. Reload to see it.');
    }
    var p = out.pools.filter(function (x) { return x.name === (me.pool || me.period); })[0];
    var open = p ? p.openNow : [];
    var want = String(item == null ? '' : item).trim();
    var noPref = !want || Engine.canon(want) === Engine.canon(d.settings.sentinel || Engine.DEFAULT_SENTINEL);
    if (!noPref && open.indexOf(want) < 0) throw new Error('TAKEN:' + want);

    var at = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
    d.settings.followUpPicks = d.settings.followUpPicks || {};
    d.settings.followUpPicks[me.key] = { item: noPref ? '' : want, at: at };
    saveDraft_(d);
    appendRows_('AuditLog', [{ DraftID: d.id, Step: 'pick', Period: me.pool || me.period, Email: email,
      Phase: 'FollowUpPick', OrderPosition: '', ChoicesJSON: '', OpenItemsBeforeJSON: JSON.stringify(open),
      Result: at, Note: 'Follow-up pick: ' + (noPref ? 'No Preference' : want) }]);
    return api_studentState(viewAs);
  });
}
