#!/usr/bin/env node
// A stand-in for clasp, used only by tests/release-check.js. It keeps a pretend Apps Script
// project (source, saved versions, deployments) in the JSON file named by FAKE_CLASP_STATE.
// Supports the commands scripts/release.js uses, with --json output shaped like clasp 3.4.1.
'use strict';
const fs = require('fs');
const path = require('path');

const statePath = process.env.FAKE_CLASP_STATE;
const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
const save = () => fs.writeFileSync(statePath, JSON.stringify(state, null, 2));

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const project = opt('--project');
const dir = path.dirname(project);
const skip = new Set(['--project', '--versionNumber', '--description']);
const positional = args.filter((a, i) => !a.startsWith('--') && !skip.has(args[i - 1]));
const [command, ...rest] = positional;
const out = v => console.log(JSON.stringify(v, null, 2));

if (state.failOn === command) { console.error('fake clasp: ' + command + ' failed'); process.exit(1); }

if (command === 'push') {
  state.head = {};
  fs.readdirSync(dir).filter(f => f !== '.clasp.json').forEach(f => { state.head[f] = fs.readFileSync(path.join(dir, f), 'utf8'); });
  state.pushes = (state.pushes || 0) + 1;
  save(); out(Object.keys(state.head));
} else if (command === 'pull') {
  const n = opt('--versionNumber');
  const files = n ? state.versions[Number(n) - 1] : state.head;
  Object.keys(files).forEach(f => fs.writeFileSync(path.join(dir, f), files[f]));
  out({ pulledFiles: Object.keys(files), deletedFiles: [] });
} else if (command === 'create-version') {
  state.versions.push(Object.assign({}, state.head));
  save(); out({ versionNumber: state.versions.length });
} else if (command === 'list-deployments') {
  out([{ deploymentId: 'HEAD-ID', versionNumber: undefined, description: '' }].concat(state.deployments));
} else if (command === 'update-deployment') {
  const d = state.deployments.find(x => x.deploymentId === rest[0]);
  if (!d) { console.error('no such deployment'); process.exit(1); }
  d.versionNumber = Number(opt('--versionNumber')); d.description = opt('--description');
  save(); out({ deploymentId: d.deploymentId, versionNumber: d.versionNumber });
} else if (command === 'create-deployment') {
  const d = { deploymentId: 'NEW-' + (state.deployments.length + 1), versionNumber: Number(opt('--versionNumber')), description: opt('--description') };
  state.deployments.push(d);
  save(); out({ deploymentId: d.deploymentId, versionNumber: d.versionNumber });
} else {
  console.error('fake clasp: unsupported command ' + command); process.exit(1);
}
