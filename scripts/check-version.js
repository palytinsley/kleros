#!/usr/bin/env node
// Checks the version rules in version-lib.js. Read-only: the stamp is written only by
// scripts/release.js after a verified release. `npm run check`.
const path = require('path');
const { checkVersion } = require('./version-lib');

const result = checkVersion(path.join(__dirname, '..'));
if (result.problems.length) {
  console.error('\nVersion check failed:\n- ' + result.problems.join('\n- ') + '\n');
  process.exit(1);
}
console.log('Version ' + result.shown + ' OK');
