import { migrationSql } from '../idl-codegen/database/Migration';
import { planSqlite } from '../idl-codegen/database/SqlitePlan';
import type { CanonicalObjectSchema } from '../idl-codegen/contracts/CanonicalObjectSchema';

interface Column { schemaType?: string; database?: string; table?: string; column?: string; name: string; type: string | null }
export interface Query { name: string; mode: string; sql: string; location: string; columns: Column[] | null }
export function sqlite(file: string, queries: Query[], schema?: CanonicalObjectSchema) {
  const ddl = !file && schema ? migrationSql('sqlite', schema) : undefined;
  // SQLite has one INTEGER storage class. Resolve widths from the physical origin,
  // never from the result alias (which may name an expression or a different table).
  const widths = new Map<string, string>();
  for (const table of schema ? planSqlite(schema) : []) {
    for (const column of table.columns) {
      const type = column.field.type;
      if (column.storage !== 'INTEGER' || type.kind !== 'scalar' ||
          !['int32', 'uint32', 'int64', 'bool'].includes(type.scalar)) continue;
      widths.set(JSON.stringify([table.name.toLowerCase(), column.name.toLowerCase()]), type.scalar);
    }
  }
  const { DatabaseSync } = require('node:sqlite');
  const db = ddl === undefined ? new DatabaseSync(file, { readOnly: true }) : new DatabaseSync(':memory:');
  try {
    if (ddl !== undefined) db.exec(ddl);
    for (const q of queries) {
      try {
        const stmt = db.prepare(q.sql);
        // SQLite stops at the first statement. Only SQL trivia may follow it.
        const tail = q.sql.slice(stmt.sourceSQL.length);
        if (!q.sql.startsWith(stmt.sourceSQL) || !/^(?:\s|--[^\n]*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/)*$/.test(tail)) throw new Error('expected one statement');
        const columns: Column[] = stmt.columns();
        if (widths.size) for (const c of columns) {
          if (!c.table || !c.column || (c.database && c.database !== 'main')) continue;
          const width = widths.get(JSON.stringify([c.table.toLowerCase(), c.column.toLowerCase()]));
          if (width && /^(?:.*int.*|bool|boolean)$/i.test(c.type ?? '')) c.schemaType = width;
        }
        q.columns = columns;
      } catch (e) { throw new Error(q.location + ': ' + e); }
    }
  } finally { db.close(); }
}

export function record(q: Query, target: string, column?: (name: string, type: string) => void, packedTypes?: readonly (string | undefined)[]) {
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
    let dp = overrides.get(key) ?? c.schemaType;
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
    column?.(key, dp);
    const field = /^(type|set|list|map|record|entity|table|message|enum|required|optional|include|namespace|service|union|struct|const|string|binary|float|double|bool|byte|date|time|datetime|timestamp|decimal|numeric|true|false|void)$/i.test(key) ? key + '_value' : key;
    return '  ' + (i+1) + '> ' + (field === key ? '' : '[column:' + JSON.stringify(key) + '] ') + 'optional ' + (packedTypes?.[i] ?? dp) + ' ' + field;
  });
  if (overrides.size) throw new Error(q.location + ': unused type hints ' + [...overrides.keys()].join(', '));
  return 'record ' + q.name + 'Row {\n' + fields.join('\n') + '\n}';
}
