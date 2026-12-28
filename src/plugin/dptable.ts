export { tableRelations, tableGroups } from '../idl-codegen/contracts/projectCanonicalSchema';
import { parse } from 'csv-parse/sync';
import { join } from 'node:path';
import { generate, loadSchema, loadSchemaFromSource } from '../idl-codegen/Generator';
import { planSqlite } from '../idl-codegen/database/SqlitePlan';

export interface DpTableDialect {
  readonly delimiter?: ',' | '\t';
  readonly literal?: boolean;
  /** Record two contains one scalar type per physical column. */
  readonly typeRow?: boolean;
}

/** Read delimited data without changing case, whitespace, or numeric precision. */
export function readDelimited(text: string, dialect: DpTableDialect = {}) {
  const rows: string[][] = parse(text, {
    bom: true,
    delimiter: dialect.delimiter ?? ',',
    quote: dialect.literal ? false : '"',
  });
  const columns = rows.shift();
  if (!columns || columns.some(column => !column) || new Set(columns).size !== columns.length)
    throw new Error('DpTable requires distinct, nonempty column names');
  if (!dialect.typeRow) return { columns, rows };
  const types = rows.shift();
  if (!types) throw new Error('DpTable missing type row');
  for (const [index, type] of types.entries()) {
    if (columns[index]!.includes(':') || !explicitTypes.has(type))
      throw new Error('DpTable invalid type row for ' + columns[index] + ': ' + type);
  }
  return { columns, rows, types };
}

export interface DpTableDraftOptions extends DpTableDialect {
  readonly namespace: string;
  readonly record: string;
  readonly table: string;
  /** Composite key columns in lookup order. */
  readonly key: readonly string[];
}

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const explicitTypes = new Set(['string', 'bool', 'sbyte', 'byte', 'int16', 'uint16', 'int32', 'uint32', 'int64', 'float', 'double']);
const realLiteral = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const canonicalInteger = /^(?:0|-?[1-9]\d*)$/;

function typedDelimited(text: string, dialect: DpTableDialect) {
  const { columns: headings, rows, types } = readDelimited(text, dialect);
  const columns = headings.map((heading, index) => {
    if (types) return { name: heading, type: types[index]! };
    const at = heading.lastIndexOf(':');
    if (at < 0) return { name: heading };
    const name = heading.slice(0, at);
    const type = heading.slice(at + 1);
    if (!name || !explicitTypes.has(type)) throw new Error('Invalid DpTable typed header: ' + heading);
    return { name, type };
  });
  if (new Set(columns.map(column => column.name.toLowerCase())).size !== columns.length)
    throw new Error('DpTable requires distinct physical column names');
  return { columns, rows };
}

function inferType(values: readonly string[], key: boolean): string {
  if (!values.length) return 'string';
  if (values.every(value => canonicalInteger.test(value))) {
    const numbers = values.map(value => BigInt(value));
    if (numbers.every(value => value >= -2147483648n && value <= 2147483647n)) return 'int32';
    if (numbers.every(value => value >= -(2n ** 63n) && value < 2n ** 63n)) return 'int64';
    return 'string';
  }
  if (!key && values.some(value => /[.e]/i.test(value)) &&
      values.every(value => realLiteral.test(value) && Number.isFinite(Number(value)) &&
        (!canonicalInteger.test(value) || Number.isSafeInteger(Number(value))))) return 'double';
  return 'string';
}

/** Start a new entity. Keep the reviewed IDL as the authority for subsequent imports. */
export function draftTableSchema(text: string, options: DpTableDraftOptions): string {
  const { columns, rows } = typedDelimited(text, options);
  const key = new Set(options.key);
  const fieldNames = new Map(columns.map(({ name }, index) => [name, 'col_' + (index + 1)]));
  if (!key.size || key.size !== options.key.length || options.key.some(column => !fieldNames.has(column)))
    throw new Error('DpTable key must name distinct source columns');
  if (!identifier.test(options.record) || !options.namespace.split('.').every(part => identifier.test(part)))
    throw new Error('DpTable requires valid record and namespace names');
  const fields = columns.map(({ name, type }, index) => {
    const values = rows.map(row => row[index]!);
    const present = values.filter(value => value !== '');
    const required = key.has(name) || (values.length > 0 && present.length === values.length);
    return '  ' + (index + 1) + '> [column:' + JSON.stringify(name) + '] ' +
      (required ? 'required ' : 'optional ') + (type ?? inferType(present, key.has(name))) + ' ' + fieldNames.get(name);
  });
  const schema = 'namespace ' + options.namespace + '\n\nentity ' + options.record + ' [table:' +
    JSON.stringify(options.table) + '] (key = ' + JSON.stringify(options.key.map(name => fieldNames.get(name)).join(', ')) +
    ') {\n' + fields.join('\n') + '\n}\n';
  importTable(text, schema, options.table, options);
  return schema;
}

export function tablePlan(schema: string, table: string) {
  const plan = planSqlite(loadSchemaFromSource(schema, 'table.deuk')).find(candidate => candidate.name === table);
  if (!plan) throw new Error('DpTable entity not found: ' + table);
  return plan;
}

/** Generate models, codecs and typed Find/By/Insert/Upsert/Delete managers from reviewed IDL. */
export function generateCsharpManager(schemaFile: string, mode: 'sqlite' | 'read' = 'sqlite') {
  const schema = loadSchema(schemaFile);
  return generate(schema, 'csharp', {
    templateRoot: join(__dirname, '..', '..', 'templates'),
    serializer: true,
    gateArtifacts: false,
    database: mode === 'read' ? 'sql' : 'sqlite',
    ...(mode === 'read' ? { tableReaders: true as const } : {}),
  });
}

/** Validate and bind a full scalar import before the caller starts a transaction. */
export function importTable(text: string, schema: string, table: string, dialect: DpTableDialect = {}) {
  const plan = tablePlan(schema, table);
  const { columns, rows } = typedDelimited(text, dialect);
  if (columns.length !== plan.columns.length) throw new Error('DpTable column count differs from ' + table);
  const positions = plan.columns.map(column => {
    const index = columns.findIndex(header => header.name === column.name);
    if (index < 0 || column.field.type.kind !== 'scalar' || column.split || column.packed || column.storage === 'BLOB')
      throw new Error('DpTable import requires a scalar source column: ' + column.name);
    const declared = columns[index]!.type;
    if (declared && declared !== column.field.type.scalar)
      throw new Error('DpTable header type differs from the schema: ' + column.name);
    return index;
  });
  const keys = plan.key.map(column => plan.columns.indexOf(column));
  const seen = new Set<string>();
  const bindings = rows.map((row, rowIndex) => {
    const values = plan.columns.map((column, index) => {
      const raw = row[positions[index]!]!;
      const invalid = () => new Error('DpTable ' + table + ', row ' + (rowIndex + (dialect.typeRow ? 3 : 2)) + ', column ' + column.name);
      if (column.storage === 'TEXT' && raw !== '') return raw;
      if (raw === '') {
        if (keys.includes(index)) throw invalid();
        if (column.storage === 'TEXT') return '';
        if (column.nullable) return null;
        throw invalid();
      }
      if (column.storage === 'INTEGER') {
        if (!/^[+-]?\d+$/.test(raw)) throw invalid();
        const value = BigInt(raw);
        const type = column.field.type;
        const bits = type.kind === 'scalar' ? Number(type.scalar.match(/\d+$/)?.[0] ?? 8) : 64;
        const unsigned = type.kind === 'scalar' && /^(?:u|byte|bool)/.test(type.scalar);
        const limit = 2n ** BigInt(bits - (unsigned ? 0 : 1));
        if (value < (unsigned ? 0n : -limit) || value >= limit ||
            (type.kind === 'scalar' && type.scalar === 'bool' && value > 1n)) throw invalid();
        return value;
      }
      const value = Number(raw);
      if (!realLiteral.test(raw) || !Number.isFinite(value) ||
          (column.field.type.kind === 'scalar' && column.field.type.scalar === 'float' && !Number.isFinite(Math.fround(value)))) throw invalid();
      return value;
    });
    const identity = JSON.stringify(keys.map(index => String(values[index])));
    if (seen.has(identity)) throw new Error('DpTable duplicate key in ' + table + ', row ' + (rowIndex + (dialect.typeRow ? 3 : 2)));
    seen.add(identity);
    return values;
  });
  return { plan, bindings };
}

/** Migrate an untyped or inline-typed source without reformatting its data records. */
export function addTypeRow(text: string, schema: string, table: string, dialect: DpTableDialect = {}) {
  if (dialect.typeRow) throw new Error('Expected input without a type row');
  const { plan } = importTable(text, schema, table, dialect);
  const { columns } = typedDelimited(text, dialect);
  const delimiter = dialect.delimiter ?? ',';
  const names = columns.map(({ name }) => dialect.literal || (!name.includes(delimiter) && !/["\r\n]/.test(name)) ? name : '"' + name.replace(/"/g, '""') + '"');
  const types = columns.map(({ name }) => {
    const field = plan.columns.find(column => column.name === name)!.field;
    if (field.type.kind !== 'scalar' || !explicitTypes.has(field.type.scalar))
      throw new Error('Unsupported DpTable type: ' + name);
    return field.type.scalar;
  });
  const first: unknown = parse(text, { bom: true, delimiter, quote: dialect.literal ? false : '"', raw: true, to: 1 })[0];
  if (!first || typeof first !== 'object' || !('raw' in first) || typeof first.raw !== 'string')
    throw new Error('Cannot read DpTable header');
  const source = text.replace(/^\uFEFF/, '');
  const end = first.raw.replace(/[\r\n]+$/, '').length;
  const newline = source.slice(end).match(/^(?:\r\n|\r|\n)/)?.[0] ?? '\n';
  const body = source.slice(end + newline.length);
  const result = (text.startsWith('\uFEFF') ? '\uFEFF' : '') + names.join(delimiter) + newline +
    types.join(delimiter) + newline + body;
  importTable(result, schema, table, { ...dialect, typeRow: true });
  return result;
}
