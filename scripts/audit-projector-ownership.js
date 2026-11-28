'use strict';

const fs = require('fs');
const path = require('path');

const BACKEND_ROOT = path.join(__dirname, '..', 'src', 'idl-codegen', 'backend');
const CONTRACT = path.join(
  __dirname, '..', 'src', 'idl-codegen', 'contracts', 'projectCanonicalSchema.ts',
);

const violations = [];

function record(file, line, rule, detail) {
  violations.push({ file, line, rule, detail });
}

function projectorFiles() {
  return fs.readdirSync(BACKEND_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const dir = path.join(BACKEND_ROOT, entry.name);
      return fs.readdirSync(dir)
        .filter((name) => /Projector\.ts$/.test(name))
        .map((name) => path.join(dir, name));
    });
}

function auditPrivateShortName(file, lines) {
  lines.forEach((text, index) => {
    if (/function\s+\w*[Ss]hortName\s*\(/.test(text)) {
      record(file, index + 1, 'private-shortname',
        'backend owns a private name-shortening algorithm; use lang/NamingConvention');
    }
  });
}

function auditSelfNameShortening(file, lines) {
  lines.forEach((text, index) => {
    if (/fqnShortName\(\s*(record|source)\.name\s*\)/.test(text)) {
      record(file, index + 1, 'self-name-shortening',
        'CanonicalRecord.name is already a declaration name; backend must not re-shorten it');
    }
  });
}

function auditContractNameSlot(lines) {
  const shortened = lines.filter((text) => /name:\s*fqnShortName\(/.test(text)).length;
  if (shortened < 3) {
    record(CONTRACT, 0, 'contract-name-slot',
      `name slot must carry declaration names only; shortened assignments found: ${shortened}`);
  }
  lines.forEach((text, index) => {
    if (/qualifiedName:\s*fqnShortName\(/.test(text)) {
      record(CONTRACT, index + 1, 'contract-qualified-slot',
        'qualifiedName must keep the joined name, not a shortened one');
    }
  });
}

const EXPRESSION_SLOT = /\b(schemaLiteral|getExpr|setExpr|defaultExpr|defaultLiteral|initializerLiteral|zeroValue|dumpExpression|cloneExpression)\s*[:=]/;

function auditExpressionSlots(file, lines) {
  lines.forEach((text, index) => {
    if (EXPRESSION_SLOT.test(text)) {
      record(file, index + 1, 'expression-slot',
        'projector context must carry meaning, not target-language expressions');
    }
  });
}

function auditBackendCount(files) {
  const languages = new Set(files.map((file) => path.basename(path.dirname(file))));
  if (languages.size === 0) {
    record(BACKEND_ROOT, 0, 'no-backend', 'no language projector found');
  }
  return languages;
}

const files = projectorFiles();
const languages = auditBackendCount(files);

for (const file of files) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  auditPrivateShortName(file, lines);
  auditSelfNameShortening(file, lines);
  auditExpressionSlots(file, lines);
}

auditContractNameSlot(fs.readFileSync(CONTRACT, 'utf8').split(/\r?\n/));

const root = path.join(__dirname, '..');
console.log(`[audit] languages: ${[...languages].sort().join(', ')}`);
console.log(`[audit] projector files: ${files.length}`);

if (violations.length === 0) {
  console.log(
    '[audit] ownership: clean (checked: private-shortname, self-name-shortening, contract name slots, expression slots)',
  );
  process.exit(0);
}

for (const item of violations) {
  const rel = path.relative(root, item.file).replace(/\\/g, '/');
  console.error(`[audit] ${rel}:${item.line} ${item.rule} — ${item.detail}`);
}
console.error(`[audit] violations: ${violations.length}`);
process.exit(1);
