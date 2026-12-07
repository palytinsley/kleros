#!/usr/bin/env node
/**
 * Generates synthetic Kleros fixtures. Every name and email is fake.
 * Output: fixtures/responses.csv, fixtures/schoology_roster.csv, fixtures/items.txt,
 *         src/Fixtures.js (the same data for the Apps Script dev project and tests).
 * Deterministic: re-running produces identical files.
 *
 * Built-in messiness (mirrors the real Form): lowercase names and trailing spaces,
 * sentinel mid-list, blanks between choices, repeated items, a sentinel-only list,
 * a late submission, duplicate submissions, non-submitters, an off-roster submitter,
 * a wrong period on the form, a mixed-case email, and a guaranteed strikeout
 * (6 students in Period 2 rank the same 5 items and nothing else).
 */
const fs = require('fs');
const path = require('path');
const Engine = require('../src/Engine.js');

const SENTINEL = 'No Preference - Surprise Me';
const ITEMS = [
  'Schenck v. United States (1919)', 'Gitlow v. New York (1925) *', 'Near v. Minnesota (1931) *',
  'West Virginia v. Barnette (1943)', 'Everson v. Board of Education (1947) **', 'Engel v. Vitale (1962)',
  'New York Times v. Sullivan (1964) **', 'Tinker v. Des Moines (1969) *', 'Brandenburg v. Ohio (1969) *',
  'Lemon v. Kurtzman (1971) **', 'New York Times v. United States (1971) *', 'Wisconsin v. Yoder (1972)',
  'Miller v. California (1973) **', 'Buckley v. Valeo (1976) **', 'Bethel School District v. Fraser (1986)',
  'Hazelwood v. Kuhlmeier (1988)', 'Hustler Magazine v. Falwell (1988) *', 'Texas v. Johnson (1989)',
  'Employment Division v. Smith (1990) **', 'Lee v. Weisman (1992) *', 'R.A.V. v. City of St. Paul (1992) **',
  'Santa Fe ISD v. Doe (2000) *', 'Morse v. Frederick (2007)', 'Citizens United v. FEC (2010) **',
  'Snyder v. Phelps (2011)', 'Brown v. Entertainment Merchants (2011) *', 'United States v. Alvarez (2012) *',
  'Elonis v. United States (2015) *', 'Packingham v. North Carolina (2017)',
  'Masterpiece Cakeshop v. Colorado (2018) **', 'Janus v. AFSCME (2018) **',
  'Mahanoy Area School District v. B.L. (2021)', 'Kennedy v. Bremerton School District (2022) *',
  '303 Creative v. Elenis (2023) **'
];
const POPULAR = ['Tinker v. Des Moines (1969) *', 'Morse v. Frederick (2007)', 'Texas v. Johnson (1989)',
  'Mahanoy Area School District v. B.L. (2021)', 'Snyder v. Phelps (2011)', 'Hazelwood v. Kuhlmeier (1988)',
  'Bethel School District v. Fraser (1986)', 'Engel v. Vitale (1962)'];

const FIRST = ['Avery', 'Bodhi', 'Calla', 'Dorian', 'Elio', 'Fenna', 'Galen', 'Hollis', 'Ines', 'Jory',
  'Kaia', 'Linus', 'Marlo', 'Nico', 'Oona', 'Pax', 'Quill', 'Rhea', 'Soren', 'Tamsin', 'Ulla', 'Vesper',
  'Wren', 'Xavi', 'Yusra', 'Zeke', 'Arlo', 'Briar', 'Cove', 'Dax', 'Esme', 'Flint', 'Greer', 'Haven',
  'Ivo', 'Juno', 'Kit', 'Lark', 'Milo', 'Nell', 'Orrin', 'Pia', 'Remy', 'Sage', 'Teo', 'Uma', 'Vale',
  'Wynn', 'Yael', 'Zara', 'Ansel', 'Bex', 'Cyrus', 'Delia', 'Emrys'];
const LAST = ['Abernathy', 'Bellweather', 'Castellano', 'Drummond', 'Everly', 'Fairbanks', 'Greaves',
  'Halloway', 'Ingersoll', 'Jessup', 'Kettering', 'Lindqvist', 'Marchetti', 'Northcott', 'Oyelaran',
  'Pemberton', 'Quarles', 'Rasmussen', 'Sandoval', 'Thackeray', 'Underhill', 'Valentin', 'Whitlock',
  'Xiong', 'Yardley', 'Zelinski', 'Ashdown', 'Brightwater', 'Cobalt', 'Delacroix', 'Eastman', 'Fenwick',
  'Glasswell', 'Hartigan', 'Ivers', 'Juniper', 'Kingsley', 'Lockhart', 'Moravec', 'Nightingale',
  'Ormsby', 'Pickering', 'Quimby', 'Redgrave', 'Silverman', 'Tolliver', 'Upton', 'Vanterpool',
  'Wexley', 'Yeager', 'Zamora', 'Albrecht', 'Brannigan', 'Cardenas', 'Dunmore'];

const rnd = Engine.rng('kleros-fixtures-v1', 'gen');
const pickN = (arr, n) => Engine.shuffle(arr, rnd).slice(0, n);
const email = (f, l) => `fixture.${f}.${l}@pausd.us`.toLowerCase();

// ---- roster ----
const roster = [];
function addStudents(period, n, offset) {
  for (let i = 0; i < n; i++) {
    const f = FIRST[(offset + i) % FIRST.length], l = LAST[(offset + i * 7) % LAST.length];
    roster.push({ first: f, last: l, email: email(f, l), period });
  }
}
addStudents('Period 2', 26, 0);
addStudents('Period 3', 27, 26);
// label collisions: "Yara Ka." / "Yara Ko." in P2; "Leo Par." / "Leo Pat." in P3
roster.push({ first: 'Yara', last: 'Kang', email: email('yara', 'kang'), period: 'Period 2' });
roster.push({ first: 'Yara', last: 'Kowalski', email: email('yara', 'kowalski'), period: 'Period 2' });
roster.push({ first: 'Leo', last: 'Park', email: email('leo', 'park'), period: 'Period 3' });
roster.push({ first: 'Leo', last: 'Patel', email: email('leo', 'patel'), period: 'Period 3' });

const p2 = roster.filter(s => s.period === 'Period 2');
const p3 = roster.filter(s => s.period === 'Period 3');

// ---- responses ----
const responses = [];
let minute = 0;
function ts(day, extraMin) { // Dec 3-6 2026 Pacific (UTC-8)
  minute += 7 + (extraMin || 0);
  const d = new Date(Date.UTC(2026, 11, day, 16, 0) + minute * 60000); // 08:00 PST + offset
  return d.toISOString();
}
function respond(s, choices, opts = {}) {
  const c = choices.slice(0, 5);
  while (c.length < 5) c.push('');
  responses.push({
    Timestamp: opts.ts || ts(3 + (responses.length % 4)),
    'Email Address': opts.email || s.email,
    'First name': opts.first != null ? opts.first : s.first,
    'Last name': opts.last != null ? opts.last : s.last,
    'Class period': opts.period || s.period,
    '1st choice': c[0], '2nd choice': c[1], '3rd choice': c[2], '4th choice': c[3], '5th choice': c[4],
    "I didn't repeat any case.": 'Yes'
  });
}
function randomList(n) {
  const pop = pickN(POPULAR, 2 + Math.floor(rnd() * 2));
  const rest = pickN(ITEMS.filter(i => !pop.includes(i)), 5);
  return pop.concat(rest).slice(0, n || 5);
}

const CRUNCH = POPULAR.slice(0, 5);
const nonSubmitters = new Set([p2[3].email, p2[11].email, p2[19].email, p3[5].email, p3[17].email]);
const late = p3[9];          // only submission is after cutoff -> treated as non-submitter
const dup = p2[7];           // submits twice before cutoff -> later wins
const dupLate = p3[12];      // submits before and after cutoff -> earlier counts
const crunchKids = [p2[0], p2[1], p2[2], p2[4], p2[5], p2[6]];

p2.concat(p3).forEach((s, i) => {
  if (nonSubmitters.has(s.email) || s === late) return;
  if (crunchKids.includes(s)) return respond(s, Engine.shuffle(CRUNCH, rnd));
  if (s === dup) {
    respond(s, randomList(), { ts: '2026-12-04T18:00:00.000Z' });
    return respond(s, [ITEMS[0], ITEMS[1], ITEMS[2]], { ts: '2026-12-05T18:00:00.000Z' });
  }
  if (s === dupLate) {
    respond(s, [ITEMS[3], ITEMS[4]], { ts: '2026-12-05T20:00:00.000Z' });
    return respond(s, [ITEMS[5]], { ts: '2026-12-07T17:30:00.000Z' });
  }
  const k = i % 11;
  if (k === 1) return respond(s, randomList(), { first: s.first.toLowerCase() + ' ', last: s.last.toLowerCase() + '  ' });
  if (k === 2) { const l = randomList(4); return respond(s, [l[0], l[1], SENTINEL, l[2], l[3]]); }
  if (k === 3) { const l = randomList(3); return respond(s, [l[0], '', l[1], '', l[2]]); }
  if (k === 4) { const l = randomList(3); return respond(s, [l[0], l[1], l[0], l[2], l[1]]); }
  if (k === 5) return respond(s, [SENTINEL]);
  if (k === 6) return respond(s, randomList(1));
  if (k === 7) return respond(s, randomList(), { email: '  ' + s.email.toUpperCase() + ' ' });
  respond(s, randomList());
});
respond(late, randomList(), { ts: '2026-12-07T17:15:00.000Z' });
respond(p3[20], randomList(), { period: 'Period 2' }); // wrong period on the form
const offRoster = { first: 'Quinn', last: 'Offlist', email: email('quinn', 'offlist'), period: 'Period 3' };
respond(offRoster, randomList());

responses.sort((a, b) => a.Timestamp.localeCompare(b.Timestamp));

// ---- outputs ----
const HEADER = ['Timestamp', 'Email Address', 'First name', 'Last name', 'Class period', '1st choice',
  '2nd choice', '3rd choice', '4th choice', '5th choice', "I didn't repeat any case."];
const csvCell = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
const toCsv = rows => rows.map(r => r.map(csvCell).join(',')).join('\n') + '\n';

const schoology = [
  ['US Government (Fixture Course)'], ['Exported gradebook: synthetic fixture data'], [],
  ['First Name', 'Last Name', 'Email', 'Section', 'Overall'],
  ...roster.map((s, i) => [s.first, s.last, i % 9 === 0 ? s.email.toUpperCase() : s.email,
    'US Government: ' + s.period, (80 + (i % 20)) + '%'])
];

const dir = __dirname;
fs.writeFileSync(path.join(dir, 'responses.csv'), toCsv([HEADER, ...responses.map(r => HEADER.map(h => r[h]))]));
fs.writeFileSync(path.join(dir, 'schoology_roster.csv'), toCsv(schoology));
fs.writeFileSync(path.join(dir, 'items.txt'), ITEMS.join('\n') + '\n');

const fixtures = {
  sentinel: SENTINEL,
  cutoff: '2026-12-07T08:00', // America/Los_Angeles
  cutoffMs: Date.parse('2026-12-07T16:00:00.000Z'),
  items: ITEMS,
  responseHeader: HEADER,
  responses: responses.map(r => HEADER.map(h => r[h])),
  schoologyCsv: toCsv(schoology),
  expect: {
    crunchEmails: crunchKids.map(s => s.email), crunchPeriod: 'Period 2',
    lateEmail: late.email, dupEmail: dup.email, dupLateEmail: dupLate.email,
    offRosterEmail: offRoster.email, nonSubmitters: [...nonSubmitters],
    collisions: { 'yara.kang': 'Yara Ka.', 'yara.kowalski': 'Yara Ko.', 'leo.park': 'Leo Par.', 'leo.patel': 'Leo Pat.' }
  }
};
fs.writeFileSync(path.join(dir, '..', 'src', 'Fixtures.js'),
  '/** GENERATED by fixtures/generate.js. Synthetic data only: every name and email is fake. */\n' +
  'var KLEROS_FIXTURES = ' + JSON.stringify(fixtures, null, 1) + ';\n\n' +
  "if (typeof module !== 'undefined') module.exports = KLEROS_FIXTURES;\n");

console.log(`roster ${roster.length} (P2 ${p2.length}, P3 ${p3.length}), responses ${responses.length}, items ${ITEMS.length}`);
