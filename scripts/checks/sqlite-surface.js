'use strict';

const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const run = spawnSync(
  process.execPath,
  [path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(__dirname, 'sqlite-surface', 'check.ts')],
  { cwd: ROOT, stdio: 'inherit' },
);
if (run.error) console.error(`[sqlite] failed to start: ${run.error.message}`);
process.exit(run.status === 0 ? 0 : 1);
