import { randomUUID } from 'crypto';
import { planSqlite } from '../idl-codegen/database/SqlitePlan';
import * as fs from 'fs';
import * as path from 'path';
import { generate, loadSchema, loadSchemaFromSource, writeOutput } from '../idl-codegen/Generator';
import { StrictTemplateRenderer } from '../idl-codegen/backend/StrictTemplateRenderer';
import { projectPythonRecord } from '../idl-codegen/backend/python/PythonProjector';
import { PYTHON_RESERVED } from '../idl-codegen/lang/NamingConvention';
import { Query, record, sqlite } from './sql-schema';

// Split only at real bind markers. SQL fragments never contain caller values.
function bindings(q: Query) {
  const parts: string[] = [], names: string[] = [], args: string[] = [];
  let end = 0, positional = 0;
  const tokens = /'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\/|:[A-Za-z_]\w*|\?\d*|[:@$]/g;
  const bare = q.sql.replace(tokens, (token: string, offset: number) => {
    if (!/^[:?@$]/.test(token)) return ' ';
    if (token !== '?' && !/^:[A-Za-z_]\w*$/.test(token))
      throw Error(q.location + ': use :name or anonymous ? parameters');
    const name = token === '?' ? 'arg' + (++positional) : token.slice(1);
    if (PYTHON_RESERVED.has(name) || name.startsWith('_') || ['db','None','True','False'].includes(name))
      throw Error(q.location + ': reserved parameter ' + name);
    parts.push(q.sql.slice(end, offset));
    end = offset + token.length;
    args.push(name);
    if (!names.includes(name)) names.push(name);
    return '?';
  });
  if (!/^\s*select\b/i.test(bare) || (positional && positional !== args.length))
    throw Error(q.location + ': expected SELECT with either :name or ? parameters');
  parts.push(q.sql.slice(end));
  return { parts: JSON.stringify(parts), values: args.map(n => n + ',').join(' '),
    params: names.map(n => ', ' + n + ': _Input').join('') };
}

export function pythonQueries(args: string[]) {
  const [input, ...flags] = args;
  const opts = new Map<string, string>();
  for (let i = 0; i < flags.length; i += 2) opts.set(flags[i]!, flags[i+1]!);
  const db = opts.get('--sqlite'), source = opts.get('--schema'), out = opts.get('--out');
  if (!input || !out || !(db || source) || flags.length !== (db && source ? 6 : 4) || [out, db, source].some(v => v?.startsWith('--')))
    throw Error('expected Name.sql or query directory, --sqlite schema.db or --schema schema.deuk, and --out package');
  const files = fs.statSync(input).isDirectory()
    ? fs.readdirSync(input).filter(f => f.endsWith('.sql')).sort().map(f => path.join(input, f)) : [input];
  if (!files.length || files.some(f => !f.endsWith('.sql'))) throw Error('Expected .sql files');
  const queries: Query[] = files.map(location => ({ location, name: path.basename(location, '.sql'),
    sql: fs.readFileSync(location, 'utf8'), columns: null, mode: 'many' }));
  const functions = new Set<string>();
  for (const q of queries) {
    for (const name of [q.name, q.name + '_async']) {
      if (functions.has(name) || ['None', 'True', 'False'].includes(name))
        throw Error(q.location + ': reserved or duplicate function ' + name);
      functions.add(name);
    }
  }
  const params = queries.map(bindings);
  const tables = source ? loadSchema(source) : undefined;
  sqlite(db ?? '', queries, tables);
  const plans = tables ? planSqlite(tables) : [];
  // Resolve the original table and column, even for JOINs using AS aliases.
  const packed = queries.map(q => q.columns!.map(c =>
    plans.find(t => t.name === c.table)?.columns.find(f => f.name === c.column)?.packed));
  const fields = queries.map(() => [] as string[]);
  const payloads = new Set(plans.flatMap(t => t.columns.flatMap(c => c.packed ? [c.packed.record] : [])));
  const include = source && payloads.size
    ? 'include ' + JSON.stringify(path.relative(out, source).replace(/\\/g, '/')) + '\n' : '';
  const idl = 'namespace dp.queries\n' + include + '\n' + queries.map((q,i) =>
    record(q, 'sqlite', key => fields[i]!.push(key), packed[i]!.map(p => p?.record.qualifiedName))).join('\n\n') + '\n';
  const schema = (() => {
    if (!include) return loadSchemaFromSource(idl, 'queries.deuk');
    fs.mkdirSync(out, {recursive: true});
    const temp = path.join(out, randomUUID() + '.deuk');
    fs.writeFileSync(temp, idl, {flag:'wx'});
    try { return loadSchema(temp); } finally { fs.unlinkSync(temp); }
  })();
  const templates = path.resolve(__dirname, '../../templates');
  const output = generate(schema, 'python', { templateRoot: templates, serializer: true, gateArtifacts: false });
  const binders = [...payloads].map(r => projectPythonRecord(r));
  const imports = new Set(binders.map(p => p.sourceModule));
  const methods = queries.map((q,i) => {
    const row = schema.records.find(r => r.qualifiedName === 'dp.queries.' + q.name + 'Row');
    if (!row) throw Error(q.location + ': query row was not generated');
    const model = projectPythonRecord(row);
    if (new Set(model.fields.map(f => f.memberName)).size !== model.fields.length)
      throw Error(q.location + ': duplicate Python member, use distinct aliases');
    const mapping = model.fields.map((f,j) => {
      const cell = packed[i]![j];
      let decoder = 'None';
      if (cell) {
        const payload = projectPythonRecord(cell.record);
        imports.add(payload.sourceModule);
        decoder = '_' + payload.sourceModule + '_codec.' + payload.recordName + 'Codec';
      }
      return '(' + JSON.stringify(fields[i]![j]) + ', ' + JSON.stringify(f.memberName) + ', ' +
        JSON.stringify(cell?.format ?? f.schemaKind) + ', ' + decoder + ')';
    });
    return { name: q.name, model: model.recordName, columns: '[' + mapping.join(', ') + ']', ...params[i] };
  });
  const content = new StrictTemplateRenderer().render(
    {language: 'python', templateDir: path.join(templates, 'python')},
    {templateFile: 'dp_queries.py.hbs'}, {methods, imports: [...imports], binders, packed: payloads.size > 0});
  output.push({artifact:'query-contract',path:'queries.deuk',content:idl},
    {artifact:'query-api',path:'queries.py',content});
  writeOutput(out, 'python', output);
  console.log('[deukpack] python: ' + queries.length + ' queries -> ' + out);
}
