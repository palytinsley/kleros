// Version rules shared by check-version.js and release.js. Reads only; never writes.
//   - package.json `version` 0.6.4  <->  APP_VERSION 'v.0.06.4' in src/Config.js
//   - the newest numbered heading in CHANGELOG.md (## 0.6.4) matches package.json
//   - if src/ changed since the last release, the version must have changed too.
//     "Last release" = version-stamp.json as committed in git HEAD (not the working copy),
//     so a fresh Codespace checks against the same record as every other machine.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

function shownVersion(version) {
  const [major, minor, patch] = version.split('.');
  return `v.${major}.${minor.padStart(2, '0')}.${patch}`;
}

function srcHash(root) {
  const src = path.join(root, 'src');
  const hash = crypto.createHash('sha256');
  fs.readdirSync(src).sort().forEach(f => { hash.update(f + '\0'); hash.update(fs.readFileSync(path.join(src, f))); });
  return hash.digest('hex');
}

function committedStamp(root) {
  try {
    const text = execFileSync('git', ['show', 'HEAD:version-stamp.json'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(text);
  } catch (e) {
    return null; // no commit yet, or the stamp was never committed
  }
}

/** Returns { version, shown, hash, problems: [] }. */
function checkVersion(root) {
  const problems = [];
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const shown = shownVersion(version);
  const config = fs.readFileSync(path.join(root, 'src', 'Config.js'), 'utf8');
  const appVersion = (config.match(/APP_VERSION = '([^']+)'/) || [])[1];
  if (appVersion !== shown) {
    problems.push(`package.json is ${version}, so APP_VERSION in src/Config.js should be ${shown}, not ${appVersion}.`);
  }

  const changelogPath = path.join(root, 'CHANGELOG.md');
  const changelog = fs.existsSync(changelogPath) ? fs.readFileSync(changelogPath, 'utf8') : '';
  const logVersion = (changelog.match(/^## (\d+\.\d+\.\d+)\b/m) || [])[1];
  if (logVersion !== version) {
    problems.push(`The newest numbered entry in CHANGELOG.md is ${logVersion || 'missing'}, not ${version}. ` +
      `Add a "## ${version} (date)" entry at the top saying what changed.`);
  }

  const hash = srcHash(root);
  const last = committedStamp(root);
  if (last && last.version === version && last.hash !== hash) {
    problems.push(`src/ changed since ${shown} was released. Bump the version in package.json and src/Config.js ` +
      '(last number for fixes, middle number for features) and add a CHANGELOG.md entry.');
  }
  return { version, shown, hash, problems };
}

module.exports = { checkVersion, shownVersion, srcHash, committedStamp };
