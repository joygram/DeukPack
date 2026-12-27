'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const DOCS = path.join(ROOT, 'docs');
const TREES = ['public', 'internal'];
const ROOT_PUBLIC = ['README.md', 'README.ko.md', 'SUPPORT.md', 'SUPPORT.ko.md', 'RELEASING.md'];

const violations = [];

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function rel(file) {
  return path.relative(ROOT, file).replace(/\\/g, '/');
}

for (const entry of fs.readdirSync(DOCS, { withFileTypes: true })) {
  if (entry.isDirectory() && !TREES.includes(entry.name)) {
    violations.push(`docs/${entry.name}/ is outside docs/public and docs/internal`);
  }
  if (entry.isFile() && entry.name !== 'README.md') {
    violations.push(`docs/${entry.name} must live under docs/public or docs/internal`);
  }
}

const publicFiles = [
  ...walk(path.join(DOCS, 'public')).filter((file) => file.endsWith('.md')),
  ...ROOT_PUBLIC.map((name) => path.join(ROOT, name)).filter((file) => fs.existsSync(file)),
];

let links = 0;
for (const file of publicFiles) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((text, index) => {
    if (/[\u00b7\u318d\u30fb\uff65\u2027\u2219\u22c5]/u.test(text)) {
      violations.push(`${rel(file)}:${index + 1} rewrite the sentence without middle dots`);
    }
    if (/docs\/internal\/|(^|[^\w])internal\//.test(text) && /internal\/[\w./-]+/.test(text)) {
      violations.push(`${rel(file)}:${index + 1} public document points at an internal path`);
    }
    for (const match of text.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
      const target = match[1];
      if (/^[a-z]+:/i.test(target)) continue;
      links += 1;
      const resolved = path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) {
        violations.push(`${rel(file)}:${index + 1} dead link ${target}`);
      } else if (rel(resolved).startsWith('docs/internal')) {
        violations.push(`${rel(file)}:${index + 1} public document links into docs/internal`);
      }
    }
  });
}

console.log(`[docs] public documents: ${publicFiles.length}`);
console.log(`[docs] relative links checked: ${links}`);
if (violations.length === 0) {
  console.log('[docs] boundary: clean (trees, public->internal references, dead links)');
  process.exit(0);
}
for (const line of violations) console.error(`[docs] ${line}`);
process.exit(1);
