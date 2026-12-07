#!/usr/bin/env node
// Runs scripts/release.js end to end in a throwaway copy of the repo, against a fake clasp
// (tests/fake-clasp.js) and a local bare git remote. Nothing touches Google or GitHub.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const REPO = path.join(__dirname, '..');
let failed = 0;
function check(name, ok, detail) { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail ? '\n' + detail : '')); }

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (fs.statSync(from).isDirectory()) fs.readdirSync(from).forEach(f => copy(path.join(from, f), path.join(to, f)));
  else fs.copyFileSync(from, to);
}

function setup(deployments) {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kleros-release-test-'));
  const root = path.join(tmp, 'repo');
  ['package.json', 'CHANGELOG.md', '.clasp.json', '.clasp.real.json', 'src', 'scripts',
    'tests/run.js', 'tests/api-smoke.js'].forEach(f => copy(path.join(REPO, f), path.join(root, f)));
  const g = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['init', '-q', '--bare', path.join(tmp, 'remote.git')]);
  g('init', '-q', '-b', 'main');
  g('config', 'user.email', 'test@example.test'); g('config', 'user.name', 'Release test');
  g('remote', 'add', 'origin', path.join(tmp, 'remote.git'));
  g('add', '-A'); g('commit', '-q', '-m', 'start'); g('push', '-q', 'origin', 'main');
  const statePath = path.join(tmp, 'state.json');
  fs.writeFileSync(statePath, JSON.stringify({ head: {}, versions: [], deployments: deployments || [] }));
  const run = (...a) => spawnSync(process.execPath, [path.join(root, 'scripts', 'release.js'), ...a], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, KLEROS_CLASP_CLI: path.join(REPO, 'tests', 'fake-clasp.js'), FAKE_CLASP_STATE: statePath }
  });
  const state = () => JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const done = () => fs.rmSync(tmp, { recursive: true, force: true });
  return { root, g, run, state, done };
}
const output = r => r.stdout + r.stderr;

// Bump the version (package.json, Config.js, CHANGELOG) and change a src file, in one commit.
function bumpAndChange(t, version) {
  const pkg = JSON.parse(fs.readFileSync(path.join(t.root, 'package.json'), 'utf8'));
  pkg.version = version;
  fs.writeFileSync(path.join(t.root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  const [a, b, c] = version.split('.');
  const cfg = path.join(t.root, 'src', 'Config.js');
  fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/APP_VERSION = '[^']+'/, `APP_VERSION = 'v.${a}.${b.padStart(2, '0')}.${c}'`) + '\n// change\n');
  const log = path.join(t.root, 'CHANGELOG.md');
  fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace(/^(# .*\n)/, `$1\n## ${version} (test)\n\n- A change.\n`));
}

// 1. Happy path on dev: one existing deployment gets updated and labeled LIVE.
(function () {
  const t = setup([{ deploymentId: 'DEP-1', versionNumber: 3, description: 'old' }]);
  const r = t.run('dev', 'first release');
  const s = t.state();
  check('dev release succeeds', r.status === 0, output(r));
  check('dev release pushed the source', s.pushes === 1 && Object.keys(s.head).length > 0);
  check('the existing deployment now serves the new saved version', s.deployments.length === 1 && s.deployments[0].versionNumber === 1);
  check('the existing deployment is labeled LIVE', /^LIVE /.test(s.deployments[0].description));
  check('the stamp is committed', /"hash"/.test(t.g('show', 'HEAD:version-stamp.json')));
  check('the release commit reached the remote', t.g('rev-parse', 'HEAD') === t.g('ls-remote', 'origin', 'main').split('\t')[0]);
  check('nothing left uncommitted', t.g('status', '--porcelain') === '');

  // 2. A src change without a bump is refused before anything is pushed.
  const cfg = path.join(t.root, 'src', 'Config.js');
  fs.appendFileSync(cfg, '\n// unbumped change\n');
  t.g('commit', '-qam', 'unbumped');
  const r2 = t.run('dev', 'sneaky');
  check('an unbumped src change is refused', r2.status !== 0 && /Bump the version/.test(output(r2)), output(r2));
  check('nothing was pushed for the unbumped change', t.state().pushes === 1);

  // 3. With a bump and changelog, the next release updates the same deployment.
  t.g('reset', '-q', '--hard', 'HEAD~1');
  bumpAndChange(t, '9.9.9');
  t.g('commit', '-qam', 'bump');
  const r3 = t.run('dev', 'second release');
  const s3 = t.state();
  check('a bumped release succeeds', r3.status === 0, output(r3));
  check('the same LIVE deployment moved to saved version 2, no new deployment', s3.deployments.length === 1 && s3.deployments[0].versionNumber === 2);
  t.done();
})();

// 4. Uncommitted work is refused.
(function () {
  const t = setup([{ deploymentId: 'DEP-1', versionNumber: 1, description: 'LIVE x' }]);
  fs.appendFileSync(path.join(t.root, 'src', 'Config.js'), '\n// wip\n');
  const r = t.run('dev', 'dirty');
  check('a dirty working tree is refused', r.status !== 0 && /Commit your work first/.test(output(r)), output(r));
  check('nothing pushed from a dirty tree', !t.state().pushes);
  t.done();
})();

// 5. Several unlabeled deployments: stop and ask, unless --deployment picks one.
(function () {
  const t = setup([{ deploymentId: 'A', versionNumber: 1, description: 'one' }, { deploymentId: 'B', versionNumber: 2, description: 'two' }]);
  const r = t.run('dev', 'which one');
  check('several unlabeled deployments stop the release', r.status !== 0 && /Ask Ken which \/exec link/.test(output(r)), output(r));
  check('nothing pushed while the deployment is unknown', !t.state().pushes);
  const r2 = t.run('dev', 'picked', '--deployment', 'B');
  const s = t.state();
  check('--deployment picks one and labels it LIVE', r2.status === 0 && s.deployments.find(d => d.deploymentId === 'B').versionNumber === 1 &&
    /^LIVE /.test(s.deployments.find(d => d.deploymentId === 'B').description) && s.deployments.find(d => d.deploymentId === 'A').versionNumber === 1, output(r2));
  t.done();
})();

// 6. No deployment at all: the first release creates the one LIVE deployment.
(function () {
  const t = setup([]);
  const r = t.run('dev', 'first ever');
  const s = t.state();
  check('with no deployment, one LIVE deployment is created', r.status === 0 && s.deployments.length === 1 && /^LIVE /.test(s.deployments[0].description), output(r));
  t.done();
})();

// 7. Production gates.
(function () {
  const t = setup([{ deploymentId: 'P', versionNumber: 1, description: 'LIVE prod' }]);
  const version = JSON.parse(fs.readFileSync(path.join(t.root, 'package.json'), 'utf8')).version;
  const r1 = t.run('real', 'no confirm');
  check('production without --confirm is refused (no terminal to type in)', r1.status !== 0 && /--confirm/.test(output(r1)), output(r1));
  const r2 = t.run('real', 'wrong', '--confirm', '0.0.1');
  check('production with the wrong version is refused', r2.status !== 0 && /does not match/.test(output(r2)), output(r2));
  check('nothing pushed to production without the right version', !t.state().pushes);
  t.g('checkout', '-q', '-b', 'feature');
  const r3 = t.run('real', 'from a branch', '--confirm', version);
  check('production from a branch other than main is refused', r3.status !== 0 && /only from main/.test(output(r3)), output(r3));
  t.g('checkout', '-q', 'main');
  const r4 = t.run('real', 'approved', '--confirm', version);
  check('production from main with the typed version succeeds', r4.status === 0 && t.state().deployments[0].versionNumber === 1 && t.state().pushes === 1, output(r4));
  const r5 = t.run('real', 'x', '--source-only');
  check('production has no source-only push', r5.status !== 0, output(r5));
  t.done();
})();

// 8. Source-only push (for iterating) works with uncommitted work and leaves /exec alone.
(function () {
  const t = setup([{ deploymentId: 'D', versionNumber: 7, description: 'LIVE d' }]);
  fs.appendFileSync(path.join(t.root, 'CHANGELOG.md'), '\nwip notes\n');
  const r = t.run('dev', '--source-only');
  const s = t.state();
  check('source-only push works on uncommitted work', r.status === 0 && s.pushes === 1, output(r));
  check('source-only push leaves the /exec link alone', s.deployments[0].versionNumber === 7 && s.versions.length === 0);
  check('source-only push says the link was not updated', /NOT updated/.test(output(r)));
  t.done();
})();

// 9. A changelog that lags the version is refused.
(function () {
  const t = setup([{ deploymentId: 'D', versionNumber: 1, description: 'LIVE d' }]);
  const pkgPath = path.join(t.root, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.version = '8.8.8';
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  const cfg = path.join(t.root, 'src', 'Config.js');
  fs.writeFileSync(cfg, fs.readFileSync(cfg, 'utf8').replace(/APP_VERSION = '[^']+'/, "APP_VERSION = 'v.8.08.8'"));
  t.g('commit', '-qam', 'bump without changelog');
  const r = t.run('dev', 'no changelog');
  check('a missing CHANGELOG entry is refused', r.status !== 0 && /CHANGELOG/.test(output(r)), output(r));
  t.done();
})();

console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
