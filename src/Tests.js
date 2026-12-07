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

  // --- audit completeness (phase 2 needs it) ---
  var audited = {};
  outT.audit.forEach(function (a) { if (a.email) audited[a.email] = 1; });
  check('audit has a step for every assigned student', outT.results.every(function (r) { return !r.email || audited[r.email]; }));

  lines.push((failed ? failed + ' FAILED' : 'ALL PASSED') + ' (' + lines.length + ' checks)');
  if (typeof Logger !== 'undefined') Logger.log(lines.join('\n'));
  return { failed: failed, lines: lines };
}

if (typeof module !== 'undefined') module.exports = { runEngineTests: runEngineTests };
