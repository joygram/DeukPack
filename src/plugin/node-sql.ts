import { loadSchema } from '../idl-codegen/Generator';
import * as fs from 'fs';
import * as path from 'path';
import { StrictTemplateRenderer } from '../idl-codegen/backend/StrictTemplateRenderer';
import { Query, record, sqlite } from './sql-schema';

const types: Record<string, string> = {
  int64: 'bigint', uint64: 'bigint', int32: 'number', uint32: 'number',
  float: 'number', double: 'number', bool: 'boolean', binary: 'Uint8Array', string: 'string',
};

export function nodeQueries(args: string[]) {
  const [file, ...flags] = args;
  const options = new Map<string, string>();
  for (let i = 0; i < flags.length; i += 2) options.set(flags[i]!, flags[i+1]!);
  const db = options.get('--sqlite'), out = options.get('--out');
  const source = options.get('--schema');
  if (!file || !(db || source) || !out || flags.length !== (db && source ? 6 : 4))
    throw new Error('expected Name.sql [--sqlite schema.db] [--schema schema.deuk] --out directory');
  const name = path.basename(file, '.sql');
  const sql = fs.readFileSync(file, 'utf8');
  const query: Query = { name, mode: 'many', sql, location: file, columns: null };
  sqlite(db ?? '', [query], source ? loadSchema(source) : undefined);
  // Ignore quoted identifiers, strings and comments when counting positional bindings.
  const tokens = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  if (!/^\s*select\b/i.test(tokens) || /[:@$]|\?\d/.test(tokens))
    throw new Error(file + ': expected SELECT with anonymous ? parameters');
  const fields: {key: string; kind: string; type: string}[] = [];
  record(query, 'sqlite', (key, kind) => fields.push({key, kind, type: types[kind]!}));
  const params = Array(tokens.split('?').length - 1).fill('Input').join(', ');
  const renderer = new StrictTemplateRenderer();
  fs.mkdirSync(out, {recursive: true});
  for (const ext of ['cjs', 'd.cts']) {
    const content = renderer.render(
      {language: 'node', templateDir: path.resolve(__dirname, '../../templates/javascript/node-sql')},
      {templateFile: 'query.' + ext + '.hbs'},
      {name, fields, params, count: tokens.split('?').length - 1, sql: JSON.stringify(sql)});
    fs.writeFileSync(path.join(out, name + '.' + ext), content);
  }
}
