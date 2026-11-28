#!/usr/bin/env node
// dev-install: build this checkout and install it globally as `deukpack` (a dev build, not published).
//   npm run dev:install
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// npm through the running node, so the global install lands where this node's npm puts it
function npmCli() {
  const dir = path.dirname(process.execPath);
  for (const candidate of [path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'), path.join(dir, 'npm', 'bin', 'npm-cli.js')]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('[dev-install] npm-cli.js not found next to this node');
}

function npm(args) {
  const result = spawnSync(process.execPath, [npmCli(), ...args], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`[dev-install] npm ${args.join(' ')} failed`);
    process.exit(result.status ?? 1);
  }
}

console.log(`[dev-install] building ${pkg.name} ${pkg.version}...`);
npm(['run', 'build']);

console.log('[dev-install] packing...');
const before = new Set(fs.readdirSync(root));
npm(['pack', '--ignore-scripts']);
const tgz = fs.readdirSync(root).find((file) => file.endsWith('.tgz') && !before.has(file));
if (!tgz) {
  console.error('[dev-install] npm pack wrote no tarball');
  process.exit(1);
}

try {
  console.log(`[dev-install] installing ${tgz} globally...`);
  npm(['install', '-g', path.join(root, tgz)]);
} finally {
  fs.unlinkSync(path.join(root, tgz));
}
console.log(`[dev-install] done: deukpack ${pkg.version} (dev build) is on PATH`);
