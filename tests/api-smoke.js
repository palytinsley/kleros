#!/usr/bin/env node
// Smoke-tests the server API end to end against in-memory mocks of the Apps Script
// services (SpreadsheetApp, PropertiesService, ...), using fixture data only.
// Prints counts and step names, never names or emails.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ---- mocks ----
let nextId = 1;
const files = {};
function makeSheet(name) {
  let data = [];
  const sh = {
    name, getName: () => name, setName(n) { sh.name = n; return sh; },
    getLastRow: () => { let n = data.length; while (n && data[n - 1].every(v => v === '' || v == null)) n--; return n; },
    getDataRange: () => sh.getRange(1, 1, Math.max(sh.getLastRow(), 1), Math.max(1, ...data.map(r => r.length))),
    setFrozenRows() {},
    getRange(r, c, nr = 1, nc = 1) {
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
          const v = (data[r - 1 + i] || [])[c - 1 + j]; return v == null ? '' : v; })),
        setValues(vals) { vals.forEach((row, i) => { data[r - 1 + i] = data[r - 1 + i] || []; row.forEach((v, j) => { data[r - 1 + i][c - 1 + j] = v; }); }); return this; },
        clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (data[r - 1 + i]) data[r - 1 + i][c - 1 + j] = ''; return this; },
        setFontWeight() { return this; }
      };
    }
  };
  return sh;
}
function makeSs(name) {
  const id = 'ss' + (nextId++);
  const ss = { id, name, sheets: [makeSheet('Sheet1')], getId: () => id, getName: () => ss.name, getFormUrl: () => null,
    getSheets: () => ss.sheets, getSheetByName: n => ss.sheets.find(s => s.name === n) || null,
    insertSheet(n) { const s = makeSheet(n); ss.sheets.push(s); return s; },
    deleteSheet(s) { ss.sheets = ss.sheets.filter(x => x !== s); },
    getRange(a1) { throw new Error('not mocked: ' + a1); } };
  files[id] = ss; return ss;
}
const props = {};
const ctx = vm.createContext({
  console, module: undefined,
  SpreadsheetApp: { create: makeSs, openById: id => { if (!files[id]) throw new Error('No sheet ' + id); return files[id]; } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  Session: { getActiveUser: () => ({ getEmail: () => 'ktinsley@pausd.org' }), getScriptTimeZone: () => 'America/Los_Angeles' },
  Utilities: {
    getUuid: () => 'abcd' + (nextId++),
    formatDate: (d) => d.toISOString(),
    parseDate: (s) => new Date(s + ':00-08:00')
  },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/FIXTURE/exec' }) },
  Logger: { log() {} }
});
for (const f of fs.readdirSync(path.join(__dirname, '..', 'src')).filter(f => f.endsWith('.js'))) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), ctx, { filename: f });
}
const run = src => vm.runInContext(src, ctx);

let failed = 0;
function check(name, ok) { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name); }
function expectThrow(name, fn, re) { try { fn(); check(name, false); } catch (e) { check(name, re.test(e.message)); } }

run('setupDataSheet()');
check('data sheet created with 6 tabs', files[props.KLEROS_DATA_SHEET_ID].sheets.length === 6);
let d = run('api_saveDraft(null, {name: "Fixture SCOTUS"})');
const id = d.id;
const fx = run('api_fixtureSource()');
run(`api_saveDraft(${JSON.stringify(id)}, {sourceSheetId: ${JSON.stringify(fx.id)}, sourceTab: ${JSON.stringify(fx.tab)}})`);
const hdr = run(`api_readSourceHeader(${JSON.stringify(fx.id)}, ${JSON.stringify(fx.tab)})`);
check('header read + sentinel detected', hdr.guess.choices.length === 5 && hdr.sentinel === 'No Preference - Surprise Me');
run(`api_saveDraft(${JSON.stringify(id)}, {fieldMap: ${JSON.stringify(hdr.guess)}, settings: {sentinel: ${JSON.stringify(hdr.sentinel)}}})`);
const csv = run('api_fixtureRosterText()');
ctx.__csv = csv;
const pr = run('api_parseRoster(__csv)');
check('roster header detected past preamble', pr.header[0] === 'First Name' && pr.total === 57);
d = run(`api_saveRoster(${JSON.stringify(id)}, __csv, {map: ${JSON.stringify(pr.guess)}, headerRow: ${pr.headerRow}, constPeriod: '', mode: 'replace', source: 'Schoology'})`);
check('roster saved by period', d.rosterCount === 57 && d.rosterPeriods['Period 2'] === 28);
expectThrow('preview before items fails clearly', () => run(`api_preview(${JSON.stringify(id)})`), /No items/);
ctx.__items = run('api_fixtureItems()').map(i => ({ item: i, capacity: 1 }));
d = run(`api_saveItems(${JSON.stringify(id)}, __items, 'period')`);
check('items saved', d.items.length === 34);
run(`api_saveDraft(${JSON.stringify(id)}, {settings: {cutoffOn: true, cutoff: '2026-12-07T08:00', order: 'random'}})`);

let v = run(`api_preview(${JSON.stringify(id)})`);
check('preview runs; some students blocked', v.totals.waiting > 0 && v.totals.needsTeacher > 0);
check('cutoff applied', v.checks.afterCutoff === 2);
check('submissions table written', run(`readDraftRows_('Submissions', ${JSON.stringify(id)}).length`) === 56);
expectThrow('lock refuses while students are waiting', () => run(`api_lock(${JSON.stringify(id)})`), /waiting/);

// ---- presentation mode reads the computed draft, never runs one ----
let show = run(`api_showData(${JSON.stringify(id)}, 'Period 2')`);
check('show data: act 1 reveals picks in draft order', show.act1.length > 10 &&
  show.act1.filter(e => e.kind === 'pick').every((e, i, a) => i === 0 || a[i - 1].pos <= e.pos));
check('show data: struck-out students get their own beat',
  show.act1.filter(e => e.kind === 'struck').length === show.followUp.total && show.followUp.total > 0);
check('show data: no No Preference student in act 1', show.act1.every(e => e.kind !== 'fill'));
check('show data: labels only, never an email', !/@/.test(JSON.stringify(show.act1)) &&
  show.act1.every(e => e.label && e.label !== '(unknown student)'));
check('show data: carries the QR target and the pacing settings',
  /\?page=me$/.test(show.studentUrl) && show.settings.countdownSeconds === 5 && show.settings.revealSeconds === 4);
check('show data does not change the draft',
  run(`getDraft_(${JSON.stringify(id)}).seed`) === v.draft.seed && run(`getDraft_(${JSON.stringify(id)}).status`) === 'Previewed');

// ---- the follow-up round, as the students themselves ----
const struck = v.pools.find(p => p.name === 'Period 2').needsTeacher.filter(n => n.status === 'Needs teacher');
check('period 2 has at least two struck-out students for the follow-up round', struck.length >= 2, struck.length);
const leftovers = v.pools.find(p => p.name === 'Period 2').openAfterB;
const asStudent = (email) => { ctx.Session.getActiveUser = () => ({ getEmail: () => email }); };
const asTeacher = () => { ctx.Session.getActiveUser = () => ({ getEmail: () => 'ktinsley@pausd.org' }); };

// struck.key is the student's email key; the student page identifies them by their own login
asStudent(struck[0].key);
let st = run('api_studentState()');
check('struck-out student sees the choose state with the open items',
  st.state === 'choose' && st.open.length > 0 && st.open.join('|') === leftovers.join('|'));
check('struck-out student sees their own path, all five taken', st.path.found &&
  st.path.steps.filter(s => s.kind === 'taken').length === st.path.choices.length &&
  st.path.steps[st.path.steps.length - 1].kind === 'struck');
check('student state leaks no other student', !/@/.test(JSON.stringify(st.path)));
expectThrow('a student cannot open the teacher show data', () => run(`api_showData(${JSON.stringify(id)}, 'Period 2')`), /Not authorized/);

ctx.__pick = st.open[0];
st = run(`api_studentPick(${JSON.stringify(id)}, __pick)`);
check('follow-up pick is accepted and shown back as assigned',
  st.state === 'assigned' && st.item === ctx.__pick && st.phase === 'FollowUp');
check('follow-up pick is recorded in the AuditLog with a timestamp', run(`readDraftRows_('AuditLog', ${JSON.stringify(id)})`)
  .some(a => a.Phase === 'FollowUpPick' && String(a.Result).length > 0));
expectThrow('a student cannot pick twice', () => run(`api_studentPick(${JSON.stringify(id)}, __pick)`), /CLOSED/);

asStudent(struck[1].key);
expectThrow('two students cannot take the same leftover', () => run(`api_studentPick(${JSON.stringify(id)}, __pick)`), /TAKEN/);
st = run('api_studentState()');
check('the taken item is gone from the next student’s list', st.open.indexOf(ctx.__pick) < 0);
st = run(`api_studentPick(${JSON.stringify(id)}, '')`);
check('choosing No Preference puts the student in the final fill',
  st.state === 'waiting' || (st.state === 'assigned' && st.phase === 'NoPreference'));

// a No Preference student waits for the follow-up round to close
const waiter = v.pools.find(p => p.name === 'Period 2').rows.find(r => r.phase === 'NoPreference' && r.status === 'Waiting');
check('period 2 has a No Preference student waiting', !!waiter);
asStudent(waiter.key);
const wSt = run('api_studentState()');
check('No Preference student sees the calm waiting screen',
  wSt.state === 'waiting' && !wSt.item && wSt.label === waiter.label);

asStudent('fixture.nobody.atall@pausd.us');
check('a student with no draft is told so', run('api_studentState()').state === 'notInDraft');

asTeacher();
const fxList = run('api_studentFixtureList()');
check('fixture mode offers a View-as list of synthetic students',
  fxList.students.length > 50 && fxList.students.every(s => /@pausd\.us$/.test(s.email)));

let fu = run(`api_followUpStatus(${JSON.stringify(id)}, 'Period 2')`);
check('follow-up counter counts two done, labels only',
  fu.picked === 2 && fu.total === struck.length && !/@/.test(JSON.stringify(fu)));
check('follow-up status lists picks for the board, never a surprise-me fill',
  fu.picks.length > 0 && fu.picks.every(p => p.item && p.pos && (p.kind === 'followup' || p.kind === 'teacher')));
if (struck.length > 2) {
  const ff = run(`api_finalFill(${JSON.stringify(id)}, 'Period 2')`);
  check('final fill is blocked while a struck-out student has not picked',
    ff.ok === false && ff.outstanding.length === struck.length - 2 && !/@/.test(JSON.stringify(ff)));
}

// resolve the rest of Period 2 by teacher picks, override Period 3
v = run(`api_preview(${JSON.stringify(id)})`);
const p2 = v.pools.find(p => p.name === 'Period 2');
p2.needsTeacher.forEach((n, i) => { v = run(`api_assign(${JSON.stringify(id)}, ${JSON.stringify(n.key)}, ${JSON.stringify(p2.openAfterB[i])})`); });
check('teacher picks unblock Period 2', !v.pools.find(p => p.name === 'Period 2').blocked);

const ff2 = run(`api_finalFill(${JSON.stringify(id)}, 'Period 2')`);
check('final fill runs once nobody is outstanding', ff2.ok === true && ff2.show.act2.length > 0);
check('final fill show: follow-up picks first, then the surprise-me fills', (() => {
  const kinds = ff2.show.act2.map(e => e.kind);
  const lastResolution = Math.max(kinds.lastIndexOf('followup'), kinds.lastIndexOf('teacher'));
  const firstFill = kinds.indexOf('fill');
  return lastResolution >= 0 && firstFill > lastResolution;
})());
check('final fill show carries labels only', !/@/.test(JSON.stringify(ff2.show.act2)));
check('final fill is logged', run(`readDraftRows_('AuditLog', ${JSON.stringify(id)})`).some(a => /Final fill revealed/.test(a.Note)));
check('final fill show lists the cases nobody has', ff2.show.unpicked.length > 0 &&
  ff2.show.act1.concat(ff2.show.act2).every(e => ff2.show.unpicked.indexOf(e.item) < 0));
const again = run(`api_showData(${JSON.stringify(id)}, 'Period 2')`);
check('the show remembers the final fill was revealed', again.finalRevealed === true);
check('after a reload the same final fill comes back', JSON.stringify(again.act2) === JSON.stringify(ff2.show.act2));
v = run(`api_preview(${JSON.stringify(id)})`);
const p2f = v.pools.find(p => p.name === 'Period 2');
const target = p2f.rows.find(r => r.phase === 'Chooser' && r.item);
ctx.__key = target.key; ctx.__to = p2f.openNow[0];
v = run(`api_handAssign(${JSON.stringify(id)}, __key, __to)`);
const moved = v.pools.find(p => p.name === 'Period 2');
check('hand assignment from the roster changes that student only', moved.rows.every(r =>
  r.item === (r.key === target.key ? ctx.__to : p2f.rows.find(x => x.key === r.key).item)));
check('the old item is open again and on the unpicked list', moved.openNow.indexOf(target.item) >= 0 &&
  run(`api_showData(${JSON.stringify(id)}, 'Period 2')`).unpicked.indexOf(target.item) >= 0);
expectThrow('hand assignment of a taken item is refused', () =>
  run(`api_handAssign(${JSON.stringify(id)}, __key, ${JSON.stringify(p2f.rows.find(r => r.item && r.key !== target.key).item)})`), /no longer open/);
v = run(`api_override(${JSON.stringify(id)}, 'Period 3')`);
check('override unblocks Period 3', v.totals.waiting === 0 && v.totals.needsTeacher === 0);

const lv = run(`api_lock(${JSON.stringify(id)})`);
check('lock writes results', lv.locked && lv.rows.length === 58);
check('copy text: 58 lines, 3 columns, no header', lv.copyText.split('\n').length === 58 && lv.copyText.split('\n').every(l => l.split('\t').length === 3));
const audit = run(`readDraftRows_('AuditLog', ${JSON.stringify(id)})`);
check('audit log written with events kept', audit.filter(a => a.Phase === 'Event').length === 4 &&
  audit.filter(a => a.Phase === 'Chooser').length > 0, audit.filter(a => a.Phase === 'Event').length);
check('audit log keeps the live follow-up pick rows and adds the engine’s own',
  audit.filter(a => a.Phase === 'FollowUpPick').length === 2 && audit.filter(a => a.Phase === 'FollowUp').length === 2);
check('results record the follow-up phase',
  run(`readDraftRows_('Results', ${JSON.stringify(id)})`).filter(r => r.Phase === 'FollowUp').length === 1);
check('audit log period column holds the pool', audit.filter(a => a.Phase === 'Chooser')
  .every(a => a.Period === 'Period 2' || a.Period === 'Period 3'));

// after the lock, a student sees their final state, read back from the stored tables
asStudent(struck[0].key);
const finalSt = run('api_studentState()');
check('locked draft: the student page shows the final state from Results + AuditLog',
  finalSt.state === 'assigned' && finalSt.locked === true && finalSt.item === ctx.__pick && finalSt.path.found);
check('locked student path still leaks no one else', !/@/.test(JSON.stringify(finalSt.path)));
expectThrow('picks are closed once the draft is locked', () => run(`api_studentPick(${JSON.stringify(id)}, __pick)`), /CLOSED/);
asTeacher();
const lockedShow = run(`api_showData(${JSON.stringify(id)}, 'Period 2')`);
check('locked draft presents from the stored tables', lockedShow.locked === true &&
  lockedShow.act1.length === show.act1.length && lockedShow.act2.length > 0);
check('draft status Locked', run(`getDraft_(${JSON.stringify(id)}).status`) === 'Locked');
expectThrow('locked draft refuses assign', () => run(`api_assign(${JSON.stringify(id)}, 'x', 'y')`), /locked/);
v = run(`api_unlock(${JSON.stringify(id)})`);
check('unlock clears results', run(`readDraftRows_('Results', ${JSON.stringify(id)}).length`) === 0 && !v.locked);
const seedBefore = v.draft.seed;
v = run(`api_reroll(${JSON.stringify(id)})`);
check('re-roll changes seed and clears picks', v.draft.seed !== seedBefore && Object.keys(v.draft.settings.teacherAssignments).length === 0);
check('re-roll clears the follow-up picks a stale order would invalidate',
  Object.keys(v.draft.settings.followUpPicks || {}).length === 0 &&
  run(`readDraftRows_('AuditLog', ${JSON.stringify(id)})`).some(a => /follow-up pick\(s\) cleared/.test(a.Note)));
check('re-roll logged', run(`readDraftRows_('AuditLog', ${JSON.stringify(id)})`).some(a => /Re-roll/.test(a.Note)));
ctx.Session.getActiveUser = () => ({ getEmail: () => 'student@pausd.us' });
expectThrow('non-allowlisted user refused', () => run('api_bootstrap()'), /Not authorized/);

// ---- routing: the QR link lands on the student page, teachers get the dashboard ----
let served = [];
ctx.HtmlService = {
  XFrameOptionsMode: { DEFAULT: 'DEFAULT' },
  createTemplateFromFile: (name) => {
    served.push(name);
    return { evaluate: () => ({ setTitle() { return this; }, addMetaTag() { return this; }, setXFrameOptionsMode() { return this; } }) };
  },
  createHtmlOutput: (html) => { served.push('raw'); return { setTitle() { return this; } }; }
};
run('doGet({parameter: {}})');
check('a student opening the bare link gets the student page', served.join() === 'Student');
served = [];
asTeacher();
run('doGet({parameter: {}})');
check('a teacher opening the bare link gets the dashboard', served.join() === 'Index');
served = [];
run('doGet({parameter: {page: "me"}})');
check('?page=me gives even a teacher the student page', served.join() === 'Student');

console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
