#!/usr/bin/env node
// Runs src/Tests.js against src/Engine.js + src/Fixtures.js in one shared context,
// the same way Apps Script loads them.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ctx = vm.createContext({ console, module: undefined });
for (const f of ['Engine.js', 'Fixtures.js', 'Tests.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'), ctx, { filename: f });
}
const r = vm.runInContext('runEngineTests()', ctx);
console.log(r.lines.join('\n'));
process.exit(r.failed ? 1 : 0);
