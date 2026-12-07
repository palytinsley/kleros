/**
 * Engine tests on synthetic fixtures. Pure: runs in the Apps Script editor
 * (run `runEngineTests`) and in Node (`npm test`). Output never includes
 * names or emails, only counts and check names.
 */
function fixtureDraftInput_(overrides) {
  var F = KLEROS_FIXTURES;
  var parsed = Engine.parseTable(F.schoologyCsv);
  var hr = Engine.detectHeaderRow(parsed);
  var roster = Engine.buildRoster(parsed, hr, Engine.guessRosterMap(parsed[hr]), '');
  var fieldMap = Engine.guessFieldMap(F.responseHeader);
  var subs = Engine.mapSourceRows(F.responseHeader, F.responses, fieldMap);
  var periods = {};
  roster.forEach(function (r) { periods[r.period] = 1; });
  var items = [];
  Object.keys(periods).sort().forEach(function (p) {
    F.items.forEach(function (it) { items.push({ item: it, capacity: 1, pool: p }); });
  });
  var settings = { seed: 'fixture-seed-1', order: 'random', cutoffMs: F.cutoffMs, sentinel: F.sentinel,
    poolScope: 'period', teacherAssignments: {}, overridePools: {} };
  for (var k in (overrides || {})) settings[k] = overrides[k];
  return { roster: roster, submissions: subs, items: items, settings: settings, fieldMap: fieldMap };
}

function runEngineTests() {
  var F = KLEROS_FIXTURES, E = F.expect;
  var lines = [], failed = 0;
  function check(name, ok, detail) {
    if (!ok) failed++;
    lines.push((ok ? 'PASS ' : 'FAIL ') + name + (detail && !ok ? ' (' + detail + ')' : ''));
  }
  function byKey(out) { var m = {}; out.results.forEach(function (r) { m[r.key] = r; }); return m; }
  function overCapacity(out, input) {
    var cap = {}, used = {};
    input.items.forEach(function (it) { cap[it.pool + '|' + it.item] = (cap[it.pool + '|' + it.item] || 0) + it.capacity; });
    out.results.forEach(function (r) { if (r.item) used[r.pool + '|' + r.item] = (used[r.pool + '|' + r.item] || 0) + 1; });
    return Object.keys(used).filter(function (k) { return used[k] > (cap[k] || 0); });
  }

  // --- parsing / normalization ---
  var input = fixtureDraftInput_();
  check('field map detects 5 choice columns', input.fieldMap.choices.length === 5);
  check('field map does not confuse First name with 1st choice', input.fieldMap.first === 'First name');
  check('roster parsed from Schoology CSV (57 students)', input.roster.length === 57, input.roster.length);
  check('roster periods normalized', input.roster.every(function (r) { return r.period === 'Period 2' || r.period === 'Period 3'; }));
  var idx = Engine.itemIndex(F.items);
  var n1 = Engine.normalizeChoices(['  ' + F.items[0] + ' ', '', F.items[1], F.items[0], F.sentinel, F.items[2]], F.sentinel, idx);
  check('normalize: trim, blanks, repeats, sentinel ends list', n1.list.length === 2 && n1.list[0] === F.items[0] && n1.repeats.length === 1 && n1.hitSentinel);
  check('normalize: sentinel-only list is empty', Engine.normalizeChoices([F.sentinel, F.items[0]], F.sentinel, idx).list.length === 0);
  check('normalize: asterisks are part of item names', Engine.normalizeChoices(['Tinker v. Des Moines (1969)'], F.sentinel, idx).list.length === 0);
  check('period normalizer', Engine.normPeriod('2') === 'Period 2' && Engine.normPeriod('P3') === 'Period 3' && Engine.normPeriod('US Gov: Period 2 ') === 'Period 2');
  check('name cleaner fixes lowercase + spaces', Engine.cleanName('  yara  ') === 'Yara' && Engine.cleanName('McAdams') === 'McAdams');

  // --- run with no teacher action ---
  var out = Engine.runDraft(input);
  var res = byKey(out);
  var rosterEmails = input.roster.map(function (r) { return r.email; });

  check('no item over capacity', overCapacity(out, input).length === 0, overCapacity(out, input).length);
  var counts = {};
  out.results.forEach(function (r) { counts[r.key] = (counts[r.key] || 0) + 1; });
  check('every rostered student has exactly one result row', rosterEmails.every(function (e) { return counts[e] === 1; }));
  check('each result is an item, Needs teacher, or Waiting',
    out.results.every(function (r) { return r.item ? r.status === 'Assigned' : (r.status === 'Needs teacher' || r.status === 'Waiting'); }));

  var p2 = out.pools.filter(function (p) { return p.name === E.crunchPeriod; })[0];
  check('guaranteed strikeout happens in crunch period', p2 && p2.needsTeacher.length >= 1, p2 && p2.needsTeacher.length);
  check('struck-out students block Phase C', p2.blocked &&
    out.results.filter(function (r) { return r.pool === p2.name && r.phase === 'NoPreference'; })
      .every(function (r) { return r.status === 'Waiting' && !r.item; }));
  var p3 = out.pools.filter(function (p) { return p.name === 'Period 3'; })[0];
  if (!p3.blocked) {
    check('unblocked period fills every No Preference student',
      out.results.filter(function (r) { return r.pool === 'Period 3' && r.phase === 'NoPreference'; }).every(function (r) { return !!r.item; }));
  }

  // --- submissions screening ---
  check('late-only submission excluded and treated as No Preference', res[E.lateEmail] && !res[E.lateEmail].submitted &&
    out.submissions.some(function (s) { return s.email === E.lateEmail && s.excludeReason === 'After cutoff'; }));
  var dupRows = out.submissions.filter(function (s) { return s.email === E.dupEmail; });
  check('duplicate: latest before cutoff wins', dupRows.length === 2 && dupRows.filter(function (s) { return s.included; }).length === 1 &&
    dupRows.filter(function (s) { return s.included; })[0].timestamp > dupRows.filter(function (s) { return !s.included; })[0].timestamp);
  var dl = out.submissions.filter(function (s) { return s.email === E.dupLateEmail; });
  check('duplicate after cutoff: earlier on-time submission counts', dl.filter(function (s) { return s.included; }).length === 1 &&
    dl.some(function (s) { return s.excludeReason === 'After cutoff'; }));
  check('mixed-case email matched to roster', out.checks.notOnRoster.length === 1 && out.checks.notOnRoster[0].email === E.offRosterEmail,
    out.checks.notOnRoster.length);
  check('non-submitters flagged (5 + 1 late)', out.checks.nonSubmitters.length === E.nonSubmitters.length + 1, out.checks.nonSubmitters.length);
  check('period mismatch flagged', out.checks.periodMismatch.length === 1);
  check('repeats flagged', out.checks.repeats.length > 0);

  // --- labels ---
  var lab = {};
  out.students.forEach(function (s) { lab[s.email] = s.label; });
  var colOk = Object.keys(E.collisions).every(function (k) {
    return lab['fixture.' + k + '@pausd.us'] === E.collisions[k];
  });
  check('label collisions extend last name (Yara Ka./Ko., Leo Par./Pat.)', colOk);
  var perPeriod = {};
  check('labels unique within each period', out.students.every(function (s) {
    var k = s.period + '|' + s.label; if (perPeriod[k]) return false; perPeriod[k] = 1; return true;
  }));

  // --- determinism ---
  var again = Engine.runDraft(fixtureDraftInput_());
  check('same seed reproduces identical results + audit',
    JSON.stringify(again.results) === JSON.stringify(out.results) && JSON.stringify(again.audit) === JSON.stringify(out.audit));
  var shuffledInput = fixtureDraftInput_();
  shuffledInput.submissions = Engine.shuffle(shuffledInput.submissions, Engine.rng('x', 'y'));
  shuffledInput.roster = Engine.shuffle(shuffledInput.roster, Engine.rng('x', 'z'));
  var sh = Engine.runDraft(shuffledInput);
  check('row order of inputs does not change results', JSON.stringify(byKey(sh)) === JSON.stringify(res));
  var other = Engine.runDraft(fixtureDraftInput_({ seed: 'fixture-seed-2' }));
  check('different seed changes the order', JSON.stringify(other.results) !== JSON.stringify(out.results));
  var tsRun = Engine.runDraft(fixtureDraftInput_({ order: 'timestamp' }));
  check('timestamp order: earliest submitter in crunch gets first choice', (function () {
    var crunch = tsRun.students.filter(function (s) { return E.crunchEmails.indexOf(s.email) >= 0; })
      .sort(function (a, b) { return a.timestamp - b.timestamp; });
    var r = byKey(tsRun)[crunch[0].key];
    return r.item === crunch[0].list[0];
  })());

  // --- override ---
  var ov = {}; ov[E.crunchPeriod] = true;
  var outO = Engine.runDraft(fixtureDraftInput_({ overridePools: ov }));
  check('override: Phase C runs with struck-out students in the fill', outO.results.filter(function (r) { return r.pool === E.crunchPeriod; })
    .every(function (r) { return r.status === 'Assigned'; }));
  check('override: logged in audit', outO.audit.some(function (a) { return a.phase === 'Override' && a.pool === E.crunchPeriod; }));
  check('override: no item over capacity', overCapacity(outO, input).length === 0);

  // --- teacher resolves the strikeouts ---
  var assign = {};
  out.pools.forEach(function (p) { p.needsTeacher.forEach(function (k, i) { assign[k] = p.openAfterB[i]; }); });
  var pool = out.pools.filter(function (p) { return p.name === E.crunchPeriod; })[0];
  var outT = Engine.runDraft(fixtureDraftInput_({ teacherAssignments: assign }));
  var tRes = outT.results.filter(function (r) { return r.pool === E.crunchPeriod; });
  check('teacher assignments unblock Phase C', tRes.every(function (r) { return r.status === 'Assigned'; }) &&
    tRes.filter(function (r) { return r.phase === 'TeacherAssigned'; }).length === pool.needsTeacher.length);
  check('teacher-assigned run: no item over capacity', overCapacity(outT, input).length === 0);
  var everyone = outT.results.every(function (r) { return r.item || r.status === 'Needs teacher'; });
  check('resolved run: every student has an item or Needs teacher', everyone);

  // --- follow-up round (struck-out students pick from the leftovers) ---
  var struckPool = out.pools.filter(function (p) { return p.name === E.crunchPeriod; })[0];
  var struckKeys = struckPool.struckOut.slice();
  check('struck-out students are listed for the follow-up round', struckKeys.length >= 2, struckKeys.length);
  check('follow-up counter starts at none done', struckPool.followUp.total === struckKeys.length &&
    struckPool.followUp.picked === 0 && struckPool.followUp.outstanding.length === struckKeys.length);

  var leftovers = struckPool.openAfterB.slice();
  var picks = {};
  struckKeys.forEach(function (k, i) { picks[k] = leftovers[i]; }); // each takes a different leftover
  var outF = Engine.runDraft(fixtureDraftInput_({ followUpPicks: picks }));
  var fRes = byKey(outF);
  check('follow-up picks give each student the item they chose',
    struckKeys.every(function (k) { return fRes[k].item === picks[k] && fRes[k].phase === 'FollowUp' && fRes[k].status === 'Assigned'; }));
  check('follow-up picks never exceed capacity', overCapacity(outF, input).length === 0, overCapacity(outF, input).length);
  check('follow-up picks unblock the Phase C fill',
    outF.results.filter(function (r) { return r.pool === E.crunchPeriod; }).every(function (r) { return r.status === 'Assigned'; }));
  check('follow-up counter counts the picks', (function () {
    var p = outF.pools.filter(function (x) { return x.name === E.crunchPeriod; })[0];
    return p.followUp.picked === struckKeys.length && p.followUp.outstanding.length === 0;
  })());
  check('follow-up pick is logged with its phase and timestamp', (function () {
    var at = {}; at[struckKeys[0]] = { item: leftovers[0], at: '2026-12-07 10:31:00' };
    var o = Engine.runDraft(fixtureDraftInput_({ followUpPicks: at }));
    return o.audit.some(function (a) { return a.phase === 'FollowUp' && a.result === leftovers[0] && /2026-12-07 10:31:00/.test(a.note); });
  })());

  // a struck-out student can only take an item that is open in their own pool
  var takenItem = out.results.filter(function (r) { return r.pool === E.crunchPeriod && r.item && leftovers.indexOf(r.item) < 0; })[0].item;
  var badPicks = {}; badPicks[struckKeys[0]] = takenItem;
  var outBad = Engine.runDraft(fixtureDraftInput_({ followUpPicks: badPicks }));
  check('follow-up pick of an item already taken is refused', byKey(outBad)[struckKeys[0]].status === 'Needs teacher' &&
    outBad.audit.some(function (a) { return a.phase === 'FollowUp' && /no longer open/.test(a.note); }));
  check('refused follow-up pick keeps blocking Phase C',
    outBad.pools.filter(function (x) { return x.name === E.crunchPeriod; })[0].blocked);
  var otherPool = out.pools.filter(function (p) { return p.name !== E.crunchPeriod; })[0];
  var foreign = {}; foreign[struckKeys[0]] = 'Not An Item At All';
  check('follow-up pick outside the item list is refused',
    byKey(Engine.runDraft(fixtureDraftInput_({ followUpPicks: foreign })))[struckKeys[0]].status === 'Needs teacher');
  check('one leftover cannot go to two students', (function () {
    var same = {};
    struckKeys.forEach(function (k) { same[k] = leftovers[0]; });
    var o = Engine.runDraft(fixtureDraftInput_({ followUpPicks: same }));
    var got = o.results.filter(function (r) { return r.item === leftovers[0] && r.pool === E.crunchPeriod; });
    return got.length === 1 && overCapacity(o, input).length === 0;
  })());

  // No Preference in the follow-up round -> the Phase C fill
  var npPicks = {};
  struckKeys.forEach(function (k) { npPicks[k] = F.sentinel; });
  var outNP = Engine.runDraft(fixtureDraftInput_({ followUpPicks: npPicks }));
  var npRes = byKey(outNP);
  check('struck-out student choosing No Preference joins the Phase C fill',
    struckKeys.every(function (k) { return npRes[k].phase === 'NoPreference' && npRes[k].item && npRes[k].status === 'Assigned'; }));
  check('No Preference follow-up pick is noted as such',
    struckKeys.every(function (k) { return /no preference/i.test(npRes[k].note); }));
  check('No Preference follow-up: no item over capacity', overCapacity(outNP, input).length === 0);
  check('empty follow-up pick counts as No Preference', (function () {
    var blank = {}; blank[struckKeys[0]] = '';
    var o = Engine.runDraft(fixtureDraftInput_({ followUpPicks: blank }));
    return byKey(o)[struckKeys[0]].phase === 'NoPreference';
  })());

  // determinism with follow-up picks as inputs
  check('final fill stays deterministic from seed + follow-up picks', (function () {
    var a = Engine.runDraft(fixtureDraftInput_({ followUpPicks: picks }));
    var b = Engine.runDraft(fixtureDraftInput_({ followUpPicks: picks }));
    return JSON.stringify(a.results) === JSON.stringify(b.results) && JSON.stringify(a.audit) === JSON.stringify(b.audit);
  })());
  check('a different follow-up pick changes only what it should', (function () {
    var alt = {};
    struckKeys.forEach(function (k, i) { alt[k] = leftovers[i]; });
    alt[struckKeys[0]] = leftovers[struckKeys.length]; // same student, a different leftover
    var o = Engine.runDraft(fixtureDraftInput_({ followUpPicks: alt }));
    return byKey(o)[struckKeys[0]].item === leftovers[struckKeys.length] &&
      JSON.stringify(o.results) !== JSON.stringify(outF.results);
  })());
  check('a teacher assignment overrides a follow-up pick, and says so', (function () {
    var ta2 = {}; ta2[struckKeys[0]] = leftovers[struckKeys.length];
    var o = Engine.runDraft(fixtureDraftInput_({ followUpPicks: picks, teacherAssignments: ta2 }));
    var r = byKey(o)[struckKeys[0]];
    return r.phase === 'TeacherAssigned' && r.item === leftovers[struckKeys.length] &&
      o.audit.some(function (a) { return a.phase === 'TeacherAssigned' && /follow-up pick/.test(a.note); });
  })());

  // --- student path replay (the phase 2 student page reads this) ---
  // The invariant: every string a path returns is an item name, the pool name, or a
  // fixed keyword. No student identity of any kind travels to the student page.
  var ALLOWED_WORDS = { '': 1, taken: 1, got: 1, struck: 1, followup: 1, followupNoPref: 1, nopref: 1,
    fill: 1, teacher: 1, HandAssigned: 1, Chooser: 1, TeacherAssigned: 1, NoPreference: 1, FollowUp: 1, 'Locked-in': 1 };
  var itemSet = {};
  F.items.forEach(function (i) { itemSet[i] = 1; });
  var poolSet = { 'Period 2': 1, 'Period 3': 1, Shared: 1 };
  function stringsIn(v, out) {
    out = out || [];
    if (typeof v === 'string') out.push(v);
    else if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { stringsIn(v[k], out); });
    return out;
  }
  var pathsChecked = 0, badStrings = [], mismatched = 0, shapes = { got: 0, followup: 0, fill: 0, struck: 0 };
  outF.students.forEach(function (s) {
    if (!s.email) return;
    var path = Engine.buildStudentPath(outF.audit, s.email);
    if (!path.found) return;
    pathsChecked++;
    stringsIn(path).forEach(function (v) {
      if (!ALLOWED_WORDS[v] && !itemSet[v] && !poolSet[v]) badStrings.push(v);
    });
    if (path.item !== (fRes[s.key].item || '')) mismatched++;
    path.steps.forEach(function (st) { if (shapes[st.kind] != null) shapes[st.kind]++; });
  });
  check('student path built for every student with an audit step', pathsChecked > 50, pathsChecked);
  check('student path holds only item names, the pool and fixed keywords',
    badStrings.length === 0, badStrings.slice(0, 3).join(' | '));
  check('student path item matches the student’s result row', mismatched === 0, mismatched);
  check('student path covers chooser, follow-up and fill endings',
    shapes.got > 0 && shapes.followup > 0 && shapes.fill > 0,
    shapes.got + '/' + shapes.followup + '/' + shapes.fill);
  check('struck-out path exists before any follow-up pick',
    Engine.buildStudentPath(out.audit, struckKeys[0]).steps.some(function (st) { return st.kind === 'struck'; }));

  var struckPath = Engine.buildStudentPath(out.audit, struckKeys[0]);
  check('struck-out path shows every ranked item taken, then the strikeout',
    struckPath.struckOut && struckPath.steps.length === struckPath.choices.length + 1 &&
    struckPath.steps.slice(0, -1).every(function (st) { return st.kind === 'taken'; }) &&
    struckPath.steps[struckPath.steps.length - 1].kind === 'struck');
  check('taken steps name the pick number that took the item',
    struckPath.steps.filter(function (st) { return st.kind === 'taken' && st.by && st.by.pick > 0; }).length >= 1);
  check('taken steps report other students only as a pick number', struckPath.steps.every(function (st) {
    if (st.kind !== 'taken' || !st.by) return true;
    return Object.keys(st.by).every(function (k) { return k === 'pick' || k === 'phase'; });
  }));
  var fuPath = Engine.buildStudentPath(outF.audit, struckKeys[0]);
  check('follow-up path ends on the student’s own follow-up pick',
    fuPath.steps[fuPath.steps.length - 1].kind === 'followup' &&
    fuPath.steps[fuPath.steps.length - 1].item === picks[struckKeys[0]]);
  var npPath = Engine.buildStudentPath(outNP.audit, struckKeys[0]);
  check('No Preference follow-up path shows the choice, then the fill',
    npPath.steps.some(function (st) { return st.kind === 'followupNoPref'; }) &&
    npPath.steps[npPath.steps.length - 1].kind === 'fill');
  check('unknown student gets an empty path', !Engine.buildStudentPath(out.audit, 'fixture.nobody@pausd.us').found);

  // --- projector reveal sequence ---
  var labels = {};
  outF.results.forEach(function (r) { if (r.email) labels[r.email] = r.label; });
  var show = Engine.buildShowSequence(outF.audit, labels, E.crunchPeriod);
  check('act 1 reveals the choosers in draft order', (function () {
    var picksOnly = show.act1.filter(function (e) { return e.kind === 'pick'; });
    for (var i = 1; i < picksOnly.length; i++) if (picksOnly[i].pos < picksOnly[i - 1].pos) return false;
    return picksOnly.length > 10;
  })());
  check('act 1 gives struck-out students their own beat',
    show.act1.filter(function (e) { return e.kind === 'struck'; }).length === struckKeys.length);
  check('act 1 never reveals a No Preference student',
    show.act1.every(function (e) { return e.kind !== 'fill'; }));
  check('act 2 puts follow-up picks before the No Preference fills', (function () {
    var kinds = show.act2.map(function (e) { return e.kind; });
    var lastFU = kinds.lastIndexOf('followup'), firstFill = kinds.indexOf('fill');
    return lastFU >= 0 && firstFill >= 0 && lastFU < firstFill;
  })());
  check('reveal sequence carries a label and a rank, never an email', (function () {
    var json = JSON.stringify(show);
    return show.act1.every(function (e) { return e.label && e.label !== '(unknown student)'; }) &&
      json.indexOf('@pausd.us') < 0 && show.act1.some(function (e) { return e.rank === 1; });
  })());
  check('reveal sequence is scoped to one pool', (function () {
    var other = Engine.buildShowSequence(outF.audit, labels, 'Period 3');
    var mine = {};
    show.act1.concat(show.act2).forEach(function (e) { mine[e.label] = 1; });
    var overlap = other.act1.concat(other.act2).filter(function (e) { return mine[e.label]; });
    return other.act1.length > 10 && overlap.length === 0 &&
      show.act1.length + show.act2.length < outF.audit.length;
  })());

  // --- hand assignments from the roster table ---
  var assignedMap = function (o) { var m = {}; o.results.forEach(function (r) { m[r.key] = r.item; }); return m; };
  var othersSame = function (a, b, skip) {
    var x = assignedMap(a), y = assignedMap(b);
    return Object.keys(x).every(function (k) { return skip[k] || x[k] === y[k]; });
  };
  var base = Engine.runDraft(fixtureDraftInput_({ followUpPicks: picks }));
  var basePool = base.pools.filter(function (p) { return p.name === E.crunchPeriod; })[0];
  var inCrunch = base.results.filter(function (r) { return r.pool === E.crunchPeriod; });
  var mover = inCrunch.filter(function (r) { return r.phase === 'Chooser' && r.item; })[0];
  var second = inCrunch.filter(function (r) { return r.phase === 'Chooser' && r.item; })[1];
  var spare = basePool.openNow[0];
  var skip = {}; skip[mover.key] = 1; skip[second.key] = 1;
  var late = [{ key: mover.key, item: spare, afterFill: true }, { key: second.key, item: mover.item, afterFill: true }];
  var outH = Engine.runDraft(fixtureDraftInput_({ followUpPicks: picks, handEdits: late }));
  check('hand change after the fill moves that student only', !!spare && byKey(outH)[mover.key].item === spare &&
    byKey(outH)[mover.key].phase === 'HandAssigned' && othersSame(base, outH, skip));
  check('a later hand change can take the item an earlier one left', byKey(outH)[second.key].item === mover.item);
  check('hand changes never exceed capacity', overCapacity(outH, input).length === 0);
  var taken = Engine.runDraft(fixtureDraftInput_({ followUpPicks: picks,
    handEdits: [{ key: mover.key, item: second.item, afterFill: true }] }));
  check('a hand change to a taken item is refused', byKey(taken)[mover.key].item === mover.item && othersSame(base, taken, {}));
  var waiter = out.results.filter(function (r) { return r.pool === E.crunchPeriod && r.status === 'Waiting'; })[0];
  var reserved = p2.openNow[0];
  var outW = Engine.runDraft(fixtureDraftInput_({ handEdits: [{ key: waiter.key, item: reserved }],
    overridePools: (function () { var o = {}; o[E.crunchPeriod] = true; return o; })() }));
  check('a hand assignment before the fill is reserved from it', byKey(outW)[waiter.key].item === reserved &&
    overCapacity(outW, input).length === 0);
  var handPath = Engine.buildStudentPath(outH.audit, mover.key);
  check('hand-changed student path ends on the teacher assignment', handPath.item === spare &&
    handPath.steps[handPath.steps.length - 1].kind === 'teacher');
  var handLabels = {};
  outH.results.forEach(function (r) { handLabels[r.email] = r.label; });
  var handShow = Engine.buildShowSequence(outH.audit, handLabels, E.crunchPeriod);
  var moverRows = handShow.act1.concat(handShow.act2).filter(function (e) { return e.label === mover.label; });
  check('projector shows the hand-changed item in the same row', moverRows.length === 1 && moverRows[0].item === spare);

  // --- audit completeness (phase 2 needs it) ---
  var audited = {};
  outT.audit.forEach(function (a) { if (a.email) audited[a.email] = 1; });
  check('audit has a step for every assigned student', outT.results.every(function (r) { return !r.email || audited[r.email]; }));

  lines.push((failed ? failed + ' FAILED' : 'ALL PASSED') + ' (' + lines.length + ' checks)');
  if (typeof Logger !== 'undefined') Logger.log(lines.join('\n'));
  return { failed: failed, lines: lines };
}

if (typeof module !== 'undefined') module.exports = { runEngineTests: runEngineTests };
