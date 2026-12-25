import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { generate, loadSchemaFromSource, writeOutput } from '../../idl-codegen/Generator';
import { StrictTemplateRenderer } from '../../idl-codegen/backend/StrictTemplateRenderer';
import { projectCsharpRecord } from '../../idl-codegen/backend/csharp/CsharpProjector';

interface Column { name: string; type: string | null }
interface Query { name: string; mode: string; sql: string; location: string; columns: Column[] | null }
const templates = path.resolve(__dirname, '../../../templates');
const scan = path.join(templates, 'sql-scan');

function run(bin: string, args: string[], input = '') {
  const r = spawnSync(bin, args, { input, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return r.stdout;
}

function files(dir: string, out: string): string[] {
  const result: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, entry.name);
    if (entry.isDirectory() && name !== out && !['bin', 'obj', 'node_modules'].includes(entry.name) && !entry.name.startsWith('.'))
      result.push(...files(name, out));
    if (entry.isFile() && name.endsWith('.cs')) result.push(name);
  }
  return result.sort();
}

function sqlite(file: string, queries: Query[]) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    for (const q of queries) {
      try {
        const stmt = db.prepare(q.sql);
        // SQLite stops at the first statement. Only SQL trivia may follow it.
        const tail = q.sql.slice(stmt.sourceSQL.length);
        if (!q.sql.startsWith(stmt.sourceSQL) || !/^(?:\s|--[^\n]*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/)*$/.test(tail)) throw new Error('expected one statement');
        q.columns = stmt.columns();
      } catch (e) { throw new Error(q.location + ': ' + e); }
    }
  } finally { db.close(); }
}

function record(q: Query, target: string) {
  if (!['many', 'one', 'stream'].includes(q.mode) || !/^[A-Z]\w*$/.test(q.name))
    throw new Error(q.location + ': expected PascalCase name and many, one or stream');
  if (!q.columns?.length) throw new Error(q.location + ': no result columns');
  const overrides = new Map([...q.sql.matchAll(/^\s*--\s*dp:\s*(\w+)\s+(\w+)\s*$/gm)].map(m => [m[1]!, m[2]!]));
  const names = new Set<string>();
  const fields = q.columns.map((c, i) => {
    const key = c.name;
    if (typeof key !== 'string' || !/^[A-Za-z_]\w*$/.test(key) || names.has(key.toLowerCase()))
      throw new Error(q.location + ': missing, invalid or duplicate column ' + key + ', use AS');
    names.add(key.toLowerCase());
    const type = (c.type || '').toLowerCase().replace(/\(.*/, '').trim();
    let dp = overrides.get(key);
    overrides.delete(key);
    if (!dp) {
      if (/^(bit|bool|boolean)$/.test(type)) dp = 'bool';
      else if (/^(int|int2|int4|int8|integer|bigint|smallint|tinyint|mediumint|serial|bigserial)$/.test(type)) dp = 'int64';
      else if (/^(float|float4|float8|real|double|double precision)$/.test(type)) dp = 'double';
      else if (/^(text|varchar|nvarchar|char|nchar|character varying|character|longtext|mediumtext|tinytext)$/.test(type)) dp = 'string';
      else if (/^(blob|bytea|binary|varbinary|image)$/.test(type)) dp = 'binary';
    }
    if (!dp || !/^(bool|int32|int64|uint32|uint64|float|double|string|binary)$/.test(dp))
      throw new Error(q.location + ': ' + target + ' column ' + key + ' needs a supported SQL cast or -- dp: ' + key + ' int64');
    const field = /^(type|set|list|map|record|entity|table|message|enum|required|optional|include|namespace|service|union|struct|const|string|binary|float|double|bool|byte|date|time|datetime|timestamp|decimal|numeric|true|false|void)$/i.test(key) ? key + '_value' : key;
    return '  ' + (i+1) + '> ' + (field === key ? '' : '[column:' + JSON.stringify(key) + '] ') + 'optional ' + dp + ' ' + field;
  });
  if (overrides.size) throw new Error(q.location + ': unused type hints ' + [...overrides.keys()].join(', '));
  return 'record ' + q.name + 'Row {\n' + fields.join('\n') + '\n}';
}

export function sqlQueries(args: string[]) {
  const [dir, ...options] = args;
  const flags = new Map<string, string>();
  for (let i = 0; i < options.length; i += 2) {
    const k = options[i]!;
    if (!['--target','--sqlite','--out','--namespace'].includes(k) || !options[i+1] || flags.has(k))
      throw new Error('Invalid SQL option ' + k);
    flags.set(k, options[i+1]!);
  }
  const target = flags.get('--target') ?? 'sqlite';
  if (!dir || !flags.get('--out') || !['sqlite','postgres','mssql','mysql'].includes(target) ||
      (target === 'sqlite') !== flags.has('--sqlite'))
    throw new Error('sql <dir> --target sqlite|postgres|mysql|mssql [--sqlite <db>] --out <dedicated-dir>');
  const ns = flags.get('--namespace') ?? 'dp.queries';
  if (!/^[a-zA-Z_]\w*(\.[a-zA-Z_]\w*)*$/.test(ns)) throw new Error('Invalid SQL namespace');
  const out = path.resolve(flags.get('--out')!);
  const cache = path.resolve('obj', 'deukpack-sql', target);
  const sources = files(path.resolve(dir), out);
  run('dotnet', ['build', path.join(scan, 'Scan.csproj'), '--artifacts-path', cache, '-p:DpTarget=' + target, '-v:q']);
  const queries: Query[] = JSON.parse(run('dotnet', [path.join(cache, 'bin/Scan/debug/Scan.dll'), target], JSON.stringify(sources)));
  if (!queries.length) throw new Error('No [DpQuery] properties for ' + target);
  queries.sort((a,b) => a.name.localeCompare(b.name, 'en'));
  for (let i = 1; i < queries.length; i++)
    if (queries[i-1]!.name === queries[i]!.name) throw new Error('Duplicate query ' + queries[i]!.name + ' at ' + queries[i]!.location);
  if (target === 'sqlite') sqlite(flags.get('--sqlite')!, queries);
  if (target === 'mysql') {
    const columns = JSON.parse(run(process.execPath, [path.join(scan, 'mysql.cjs')], JSON.stringify(queries)));
    queries.forEach((q, i) => { q.columns = columns[i]; });
  }
  const idl = 'namespace ' + ns + '\n\n' + queries.map(q => record(q, target)).join('\n\n') + '\n';
  const schema = loadSchemaFromSource(idl, 'queries.deuk');
  const output = generate(schema, 'csharp', { templateRoot: templates, serializer: false, gateArtifacts: false, database: 'sql', strictSqlProjection: true });
  const records = schema.records.map(projectCsharpRecord);
  const methods = queries.map((q, i) => {
    const row = records[i]!.recordName;
    const result = q.mode === 'one' ? row + '?' : (q.mode === 'many' ? 'List' : 'IEnumerable') + '<' + row + '>';
    const method = q.mode === 'one' ? 'ReadOne' : q.mode === 'many' ? 'ReadAll' : 'Read';
    const tryMethod = q.mode === 'one' ? 'ReadOne' : 'ReadAll';
    const tryResult = q.mode === 'one' ? result : 'List<' + row + '>';
    return { name: q.name, row, result, method, tryMethod, tryResult, sql: JSON.stringify(q.sql) };
  });
  const api = new StrictTemplateRenderer().render(
    { language: 'csharp', templateDir: path.join(templates, 'csharp') },
    { templateFile: 'dp_queries.cs.hbs' }, { namespaceName: records[0]!.namespaceName, methods });
  for (const file of output) {
    if (file.path.endsWith('.cs') && !file.content.startsWith('#nullable'))
      Object.assign(file, { content: '#nullable enable\n' + file.content });
  }
  output.push({ artifact: 'query-contract', path: 'queries.deuk', content: idl },
    { artifact: 'query-api', path: 'DpQueries.g.cs', content: api });
  const marker = path.join(out, '.deukpack-generated');
  const expected = output.map(f => f.path).sort().join('\n') + '\n';
  if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8') !== expected ||
      output.some(f => !fs.existsSync(path.join(out, f.path)) || fs.readFileSync(path.join(out, f.path), 'utf8') !== f.content))
    writeOutput(out, 'csharp', output);
  console.log('[deukpack] ' + target + ': ' + queries.length + ' queries -> ' + out);
}
