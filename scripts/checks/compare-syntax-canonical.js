'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const DRIVER = path.join(__dirname, 'compare-syntax-canonical.ts');

const tsx = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
if (!fs.existsSync(tsx)) {
  console.error(`[tri] tsx runner not found: ${tsx}`);
  process.exit(1);
}

const run = spawnSync(process.execPath, [tsx, DRIVER], {
  cwd: ROOT,
  encoding: 'utf8',
  maxBuffer: 32 * 1024 * 1024,
});

process.stdout.write(run.stdout ?? '');
process.stderr.write(run.stderr ?? '');

if (run.error) {
  console.error(`[tri] failed to start: ${run.error.message}`);
  process.exit(1);
}

process.exit(run.status === 0 ? 0 : 1);
