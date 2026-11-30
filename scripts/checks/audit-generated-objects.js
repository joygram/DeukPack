'use strict';

const fs = require('fs');
const path = require('path');

const stageDir = process.argv[2];
if (!stageDir) {
  console.error('[audit] usage: audit-generated-objects <stageDir>');
  process.exit(1);
}

const LANGUAGES = fs
  .readdirSync(path.join(__dirname, '..', '..', 'templates'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

const CLAUSES = [
  { key: 'dpSchema', patterns: [/dpSchema|dp_schema|DpSchema/] },
  { key: 'dpGet', patterns: [/dpGet|dp_get|DpGet/] },
  { key: 'dpSet', patterns: [/dpSet|dp_set|DpSet|dpPut|dp_put|DpPut/] },
  { key: 'fieldId', patterns: [/\bid\b\s*[:=]|"id"|'id'/] },
  { key: 'schemaName', patterns: [/schemaName|schema_name|SchemaName/] },
  { key: 'cardinality', patterns: [/cardinality|Cardinality/] },
  { key: 'typeShape', patterns: [/schemaKind|schema_kind|SchemaKind/] },
  { key: 'default', patterns: [/hasDefault|has_default|HasDefault|defaultValue|default_value/] },
  // `{ schemaKind: 'list', element }`: the shorthand member is the same nested shape
  { key: 'nestedShape', patterns: [/element\s*[:=]|"element"|'element'|dp_element_|Element:|\.element\b|\belement\s*\}/] },
  { key: 'rejectUnknownId', patterns: [/unknown field id|unknown_field_id|UnknownFieldId/] },
  { key: 'dpDump', patterns: [/dpDump|dp_dump|DpDump/] },
  { key: 'dpClone', patterns: [/dpClone|dp_clone|DpClone/] },
  { key: 'enumToWire', patterns: [/ToWire|to_wire|toWire/] },
  { key: 'enumFromWire', patterns: [/FromWire|from_wire|fromWire/] },
  { key: 'enumToName', patterns: [/ToSchemaName|to_schema_name|toSchemaName/] },
  { key: 'enumFromName', patterns: [/FromSchemaName|from_schema_name|fromSchemaName/] },
];

function readAll(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...readAll(full));
    } else {
      out.push({ name: entry.name, text: fs.readFileSync(full, 'utf8') });
    }
  }
  return out;
}

const grid = {};

for (const language of LANGUAGES) {
  const dir = path.join(stageDir, language);
  if (!fs.existsSync(dir)) {
    grid[language] = { missing: true };
    continue;
  }

  const files = readAll(dir);
  const corpus = files.map((f) => f.text).join('\n');
  const row = {};

  for (const clause of CLAUSES) {
    row[clause.key] = clause.patterns.some((p) => p.test(corpus));
  }

  grid[language] = row;
}

const header = ['clause', ...LANGUAGES];
const widths = header.map((h) => h.length);
const rows = [];

for (const clause of CLAUSES) {
  const cells = [clause.key];
  for (const language of LANGUAGES) {
    const row = grid[language];
    cells.push(row.missing ? '?' : row[clause.key] ? 'O' : 'X');
  }
  rows.push(cells);
  cells.forEach((cell, i) => {
    widths[i] = Math.max(widths[i], cell.length);
  });
}

const line = (cells) => cells.map((c, i) => c.padEnd(widths[i])).join(' | ');
console.log(line(header));
console.log(widths.map((w) => '-'.repeat(w)).join('-+-'));
for (const row of rows) {
  console.log(line(row));
}

const holes = [];
for (const clause of CLAUSES) {
  for (const language of LANGUAGES) {
    if (!grid[language].missing && !grid[language][clause.key]) {
      holes.push(`${language}/${clause.key}`);
    }
  }
}

console.log('');
console.log(`[audit] contract cells: ${CLAUSES.length * LANGUAGES.length}`);
console.log(`[audit] unmet cells: ${holes.length}`);
if (holes.length > 0) {
  console.log(`[audit] unmet: ${holes.join(', ')}`);
  process.exit(1);
}
