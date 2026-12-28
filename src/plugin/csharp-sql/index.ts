import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { generate, type OutputFile, loadSchema, loadSchemaFromSource, writeOutput } from '../../idl-codegen/Generator';
import { StrictTemplateRenderer } from '../../idl-codegen/backend/StrictTemplateRenderer';
import { namespaceOf, projectCsharpRecord } from '../../idl-codegen/backend/csharp/CsharpProjector';

import { planSqlite } from '../../idl-codegen/database/SqlitePlan';
import { Query, sqlite, record } from '../sql-schema';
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

export function sqlQueries(args: string[]) {
  const [dir, ...options] = args;
  const flags = new Map<string, string>();
  for (let i = 0; i < options.length; i += 2) {
    const k = options[i]!;
    if (!['--target','--sqlite','--schema','--out','--namespace','--table-readers'].includes(k) || !options[i+1] || flags.has(k))
      throw new Error('Invalid SQL option ' + k);
    flags.set(k, options[i+1]!);
  }
  const target = flags.get('--target') ?? 'sqlite';
  if (!dir || !flags.get('--out') || !['sqlite','postgres','mssql','mysql'].includes(target) ||
      (target === 'sqlite') !== (flags.has('--sqlite') || flags.has('--schema')))
    throw new Error('sql <dir> --target sqlite|postgres|mysql|mssql [--sqlite <db>] [--schema <schema.deuk>] --out <dedicated-dir>');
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
  const source = flags.has('--schema') ? loadSchema(flags.get('--schema')!) : undefined;
  const selected = flags.get('--table-readers')?.split(',').map(name => name.trim());
  if (selected && (!source || target !== 'sqlite')) throw new Error('--table-readers requires a SQLite schema');
  if (target === 'sqlite') sqlite(flags.get('--sqlite') ?? '', queries, source);
  // A shared generation unit supplies the table records and mapper. Require every declared column. A deployed table may have extra physical columns.
  const shared = new Map<Query, string>();
  if (source && selected) {
    const tables = new Map(planSqlite(source, selected).map(t => [t.name, t]));
    for (const q of queries) {
      const columns = q.columns;
      const table = tables.get(columns?.[0]?.table ?? '');
      if (!table || !columns || columns.length < table.columns.length || /^\s*--\s*dp:/m.test(q.sql)) continue;
      const actual = new Set(columns.map(c => c.name));
      if (actual.size !== columns.length || columns.some(c => c.database !== 'main' || c.table !== table.name || c.column !== c.name) ||
          table.columns.some(c => !actual.has(c.name))) continue;
      shared.set(q, projectCsharpRecord(table.record).recordName);
    }
  }
  if (target === 'mysql') {
    const columns = JSON.parse(run(process.execPath, [path.join(scan, 'mysql.cjs')], JSON.stringify(queries)));
    queries.forEach((q, i) => { q.columns = columns[i]; });
  }
  const idl = 'namespace ' + ns + '\n\n' + queries.filter(q => !shared.has(q)).map(q => record(q, target)).join('\n\n') + '\n';
  const schema = loadSchemaFromSource(idl, 'queries.deuk');
  const output: OutputFile[] = selected ? [] : generate(schema, 'csharp', { templateRoot: templates, serializer: false, gateArtifacts: false, database: 'sql', strictSqlProjection: true });
  const records = schema.records.map(projectCsharpRecord);
  let next = 0;
  const methods = queries.map(q => {
    const row = shared.get(q) ?? records[next++]!.recordName;
    const result = q.mode === 'one' ? row + '?' : (q.mode === 'many' ? 'List' : 'IEnumerable') + '<' + row + '>';
    const method = q.mode === 'one' ? 'ReadOne' : q.mode === 'many' ? 'ReadAll' : 'Read';
    const tryMethod = q.mode === 'one' ? 'ReadOne' : 'ReadAll';
    const tryResult = q.mode === 'one' ? result : 'List<' + row + '>';
    return { name: q.name, row, result, method, tryMethod, tryResult, sql: JSON.stringify(q.sql) };
  });
  const api = new StrictTemplateRenderer().render(
    { language: 'csharp', templateDir: path.join(templates, 'csharp') },
    { templateFile: 'dp_queries.cs.hbs' }, { namespaceName: namespaceOf(ns.split('.'), 'SQL queries'), methods });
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
