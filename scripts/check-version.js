#!/usr/bin/env node
// Runs before every push/deploy: refuses if src/ changed but the version did not.
// version-stamp.json records the version and a hash of src/ from the last push.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const src = path.join(root, 'src');
const stampFile = path.join(root, 'version-stamp.json');
const fail = msg => { console.error('\nVersion check failed: ' + msg + '\n'); process.exit(1); };

const version = require(path.join(root, 'package.json')).version;
const [major, minor, patch] = version.split('.');
const shown = `v.${major}.${minor.padStart(2, '0')}.${patch}`;
const config = fs.readFileSync(path.join(src, 'Config.js'), 'utf8');
const appVersion = (config.match(/APP_VERSION = '([^']+)'/) || [])[1];
if (appVersion !== shown) {
  fail(`package.json is ${version}, so APP_VERSION in src/Config.js should be ${shown}, not ${appVersion}.`);
}

const hash = crypto.createHash('sha256');
fs.readdirSync(src).sort().forEach(f => { hash.update(f + '\0'); hash.update(fs.readFileSync(path.join(src, f))); });
const now = { version, hash: hash.digest('hex') };

const last = fs.existsSync(stampFile) ? JSON.parse(fs.readFileSync(stampFile, 'utf8')) : null;
if (last && last.version === now.version && last.hash !== now.hash) {
  fail(`src/ changed since ${shown} was pushed. Bump the version in package.json and src/Config.js ` +
    '(last number for fixes, middle number for features).');
}
fs.writeFileSync(stampFile, JSON.stringify(now, null, 2) + '\n');
console.log('Version ' + shown);
