#!/usr/bin/env node
// One command for the whole release, so no step depends on anyone remembering it.
//
//   npm run release -- "what changed"                      dev project (fixture data)
//   npm run release:real -- "what changed" --confirm 0.6.5 production (Ken approves first)
//   npm run push                                            dev source only, for iterating
//
// A release: checks git is clean -> runs the tests -> checks the version rules -> pushes
// src/ -> pulls it back and compares every file -> saves a version and verifies that
// snapshot -> updates the LIVE /exec deployment (never creates a second one) -> confirms the
// link serves the new version -> writes version-stamp.json -> commits it and pushes the
// branch to GitHub. It stops at the first failure and says what did and did not happen.
//
// Script IDs come from .clasp.json / .clasp.real.json. Deployment IDs are looked up each
// time (the live one's description starts with "LIVE") and are never written to the repo.
// Options: --deployment <id> picks the live deployment when several are unlabeled.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { execFileSync } = require('child_process');
const { checkVersion } = require('./version-lib');

const ROOT = path.join(__dirname, '..');
const LIVE = /^LIVE\b/;

function fail(msg) { const e = new Error(msg); e.release = true; throw e; }
function log(msg) { console.log(msg); }

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function claspCli() {
  if (process.env.KLEROS_CLASP_CLI) return process.env.KLEROS_CLASP_CLI; // tests use a fake
  const pkgDir = path.join(ROOT, 'node_modules', '@google', 'clasp');
  if (!fs.existsSync(pkgDir)) fail('clasp is not installed. Run npm install.');
  const bin = require(path.join(pkgDir, 'package.json')).bin;
  return path.join(pkgDir, typeof bin === 'string' ? bin : bin.clasp);
}

// Runs clasp with a project file in `dir`. Output goes through a file descriptor, which works
// in sandboxes that restrict subprocess pipes. Errors print on stderr.
function clasp(dir, ...args) {
  const outPath = path.join(dir, '..', path.basename(dir) + '-clasp-output.txt');
  const out = fs.openSync(outPath, 'w', 0o600);
  try {
    execFileSync(process.execPath, [claspCli(), '--project', path.join(dir, '.clasp.json'), '--json', ...args],
      { cwd: dir, stdio: ['ignore', out, 'inherit'], env: { ...process.env, DEBUG: '' } });
  } catch (e) {
    fail(`clasp ${args[0]} failed (see the error above). If it is an auth error, run npm run login.`);
  } finally {
    fs.closeSync(out);
  }
  const text = fs.readFileSync(outPath, 'utf8');
  try { return JSON.parse(text); } catch (e) { return text; }
}

function projectDir(parent, name, scriptId) {
  const dir = path.join(parent, name);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, '.clasp.json'), JSON.stringify({ scriptId, rootDir: '.' }));
  return dir;
}

const readText = f => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').trimEnd();

// Pulls the project (HEAD, or a saved version) into a fresh folder and compares with src/.
function verifySnapshot(parent, name, scriptId, files, ...pullArgs) {
  const dir = projectDir(parent, name, scriptId);
  clasp(dir, 'pull', ...pullArgs);
  const got = fs.readdirSync(dir).filter(f => f !== '.clasp.json').sort();
  if (JSON.stringify(got) !== JSON.stringify(files)) {
    fail(`The ${name} copy in Apps Script has files [${got.join(', ')}], expected [${files.join(', ')}].`);
  }
  files.forEach(f => {
    if (readText(path.join(dir, f)) !== readText(path.join(ROOT, 'src', f))) fail(`The ${name} copy in Apps Script differs in ${f}.`);
  });
}

function deployments(dir) {
  const list = clasp(dir, 'list-deployments');
  if (!Array.isArray(list)) fail('Could not read the deployment list from clasp.');
  // The @HEAD deployment (the editors-only /dev link) has no version number.
  return list.filter(d => d && d.deploymentId && Number.isInteger(d.versionNumber));
}

function findLive(dir, chosenId) {
  const list = deployments(dir);
  const show = list.map(d => `  ${d.deploymentId}  version ${d.versionNumber}  "${d.description || ''}"`).join('\n');
  if (chosenId) {
    const d = list.find(x => x.deploymentId === chosenId);
    if (!d) fail(`No versioned deployment has the ID ${chosenId}. Deployments:\n${show}`);
    return d;
  }
  const live = list.filter(d => LIVE.test(d.description || ''));
  if (live.length === 1) return live[0];
  if (live.length > 1) fail(`More than one deployment is labeled LIVE. Ask Ken which one his /exec link uses, then rerun with --deployment <id>.\n${show}`);
  if (list.length === 1) return list[0]; // the only one; it gets labeled LIVE below
  if (list.length === 0) return null; // none yet; the first release creates it
  fail(`Several deployments and none is labeled LIVE. Ask Ken which /exec link he uses (the URL on the QR screen ` +
    `contains its ID), then rerun with --deployment <id>. Nothing was pushed.\n${show}`);
}

async function confirmVersion(version, given) {
  const ok = v => v && (v.trim() === version || v.trim().replace(/^v\./, '').split('.').map(Number).join('.') === version);
  if (given !== undefined) {
    if (!ok(given)) fail(`--confirm ${given} does not match the version ${version}. Nothing was pushed.`);
    return;
  }
  if (!process.stdin.isTTY) fail(`Production needs Ken's typed version: rerun with --confirm <the version Ken typed in chat>. Nothing was pushed.`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise(res => rl.question(`This releases Kleros ${version} to PRODUCTION (real students).\nType the version number to continue: `, res));
  rl.close();
  if (!ok(answer)) fail('Version not confirmed. Nothing was pushed.');
}

function parseArgs(argv) {
  const opts = { target: argv[0], words: [] };
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === '--confirm') opts.confirm = argv[++i] || '';
    else if (argv[i] === '--deployment') opts.deployment = argv[++i] || '';
    else if (argv[i] === '--source-only') opts.sourceOnly = true;
    else opts.words.push(argv[i]);
  }
  opts.description = opts.words.join(' ').trim();
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!['dev', 'real'].includes(opts.target)) fail('Usage: node scripts/release.js dev|real "what changed" [--confirm X.Y.Z] [--deployment <id>] | dev --source-only');
  const real = opts.target === 'real';
  if (real && opts.sourceOnly) fail('--source-only is for dev only. Production always goes through the full release.');
  if (!opts.sourceOnly && !opts.description) fail('Say what changed: npm run release -- "what changed"');
  const name = real ? 'PRODUCTION' : 'dev';
  const projectFile = path.join(ROOT, real ? '.clasp.real.json' : '.clasp.json');
  const scriptId = JSON.parse(fs.readFileSync(projectFile, 'utf8')).scriptId;
  if (!scriptId) fail(`No scriptId in ${path.basename(projectFile)}.`);

  // 1. Git: what gets released must already be committed.
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (!opts.sourceOnly) {
    const dirty = git('status', '--porcelain');
    if (dirty) fail(`Commit your work first (the version bump, CHANGELOG.md and docs in the same commit). Uncommitted:\n${dirty}`);
  }
  if (real) {
    if (branch !== 'main') fail(`Production releases only from main; this is ${branch}. Merge with Ken's OK first. Nothing was pushed.`);
    git('fetch', 'origin', 'main');
    if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) fail('Local main and origin/main differ. Pull or push first. Nothing was pushed.');
  }

  // 2. Tests.
  for (const t of ['tests/run.js', 'tests/api-smoke.js']) {
    try { execFileSync(process.execPath, [t], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] }); }
    catch (e) { process.stdout.write(String(e.stdout || '')); fail(`${t} failed. Nothing was pushed.`); }
  }
  log('Tests: all passed');

  // 3. Version rules.
  const v = checkVersion(ROOT);
  if (v.problems.length) fail('Version check failed. Nothing was pushed.\n- ' + v.problems.join('\n- '));
  log(`Version: ${v.shown}`);
  if (real) await confirmVersion(v.version, opts.confirm);

  const files = fs.readdirSync(path.join(ROOT, 'src')).sort();
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'kleros-release-'));
  try {
    const source = projectDir(tmp, 'source', scriptId);
    files.forEach(f => fs.copyFileSync(path.join(ROOT, 'src', f), path.join(source, f)));

    // Find the live deployment before pushing, so a choice Ken has to make stops us early.
    const live = opts.sourceOnly ? null : findLive(source, opts.deployment);

    // 4. Push (always --force: clasp silently skips a changed manifest otherwise) and verify.
    clasp(source, 'push', '--force');
    verifySnapshot(tmp, 'pushed', scriptId, files);
    log(`${name} source push: verified (${files.length} files match)`);
    if (opts.sourceOnly) {
      log(`${name} /exec link: NOT updated (source-only push). Run npm run release -- "what changed" to finish.`);
      return;
    }

    // 5. Save a version, verify it, point the live deployment at it.
    const label = `${v.shown} ${opts.description}`.slice(0, 95);
    const created = clasp(source, 'create-version', label);
    const versionNumber = created && created.versionNumber;
    if (!Number.isInteger(versionNumber)) fail('clasp did not return a saved version number. The source is pushed; the /exec link was NOT updated.');
    verifySnapshot(tmp, 'saved', scriptId, files, '--versionNumber', String(versionNumber));
    const liveLabel = `LIVE ${label}`.slice(0, 100);
    let deploymentId;
    if (live) {
      deploymentId = live.deploymentId;
      clasp(source, 'update-deployment', deploymentId, '--versionNumber', String(versionNumber), '--description', liveLabel);
    } else {
      const made = clasp(source, 'create-deployment', '--versionNumber', String(versionNumber), '--description', liveLabel);
      deploymentId = made && made.deploymentId;
      log(`No web app deployment existed, so one was created. Check it is set to "Anyone with a Google account" (see README).`);
    }
    const after = deployments(source).find(d => d.deploymentId === deploymentId);
    if (!after || after.versionNumber !== versionNumber) fail(`The /exec link is not serving saved version ${versionNumber}. The source is pushed; report this to Ken.`);
    log(`${name} /exec link: now serves saved version ${versionNumber} (${v.shown})`);

    // 6. Record the release and put it on GitHub, so nothing lives only in Apps Script.
    fs.writeFileSync(path.join(ROOT, 'version-stamp.json'), JSON.stringify({ version: v.version, hash: v.hash }, null, 2) + '\n');
    git('add', 'version-stamp.json');
    if (git('status', '--porcelain')) {
      git('commit', '-m', `Release ${v.shown} to ${real ? 'production' : 'dev'} (saved version ${versionNumber}): ${opts.description}`);
    }
    try { git('push', 'origin', 'HEAD'); }
    catch (e) { fail(`Released, but git push failed: ${String(e.stderr || e.message).trim()}\nPush the branch by hand and tell Ken.`); }
    log(`GitHub: ${git('rev-parse', '--short', 'HEAD')} pushed to ${branch}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(e => {
  console.error('\nRelease stopped: ' + (e.release ? e.message : (e.stack || e.message)) + '\n');
  process.exitCode = 1;
});
