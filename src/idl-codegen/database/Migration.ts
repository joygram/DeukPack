import { planSqlite, type SqliteColumn as Column, type SqliteTable as Table } from './SqlitePlan';
import type { CanonicalObjectSchema } from '../contracts/CanonicalObjectSchema';

export const targets = ['sqlite', 'postgres', 'mysql', 'mssql'] as const;
export type Target = typeof targets[number];

function stop(message: string): never { throw new Error('[DpSql] ' + message); }
const sameSlot = (a: Column, b: Column) => a.field.id === b.field.id && a.split?.slot === b.split?.slot;
const ids = (columns: readonly Column[]) => columns.map(c => c.field.id).join(',');
const literal = (s: string) => "'" + s.replace(/'/g, "''") + "'";

function dialect(db: Target) {
  const mysql = db === 'mysql', ms = db === 'mssql', sqlite = db === 'sqlite';
  const quote = (s: string) => {
    if (/[\0\r\n]/.test(s) || (db === 'postgres' && Buffer.byteLength(s) > 63) ||
        (mysql && s.length > 64) || (ms && s.length > 128)) stop('invalid identifier: ' + s);
    const end = mysql ? '`' : ms ? ']' : '"';
    return (ms ? '[' : end) + s.split(end).join(end + end) + end;
  };
  const list = (cols: readonly Column[]) => cols.map(c => quote(c.name)).join(', ');
  function definition(t: Table, c: Column) {
    const i = t.columns.indexOf(c);
    if (sqlite) return t.definitions[i]!;
    const type = c.field.type;
    const indexed = t.key.includes(c) || t.lookups.some(l => l.columns.includes(c)) ||
      t.foreignKeys.some(f => f.column === c.name);
    const storage = {
      INTEGER: type.kind === 'scalar' && !['int64', 'uint32'].includes(type.scalar) ? 'INT' : 'BIGINT',
      REAL: ms ? 'FLOAT(53)' : 'DOUBLE PRECISION',
      TEXT: mysql ? (indexed ? 'VARCHAR(191)' : 'LONGTEXT') : ms ? (indexed ? 'NVARCHAR(450)' : 'NVARCHAR(MAX)') : 'TEXT',
      BLOB: mysql ? 'LONGBLOB' : ms ? 'VARBINARY(MAX)' : 'BYTEA',
    }[c.storage];
    if (indexed && c.storage === 'BLOB' && (ms || mysql)) stop(t.name + ': binary index needs an explicit length');
    const value = c.field.default;
    let suffix = '';
    if (value.kind === 'value') {
      const v = value.value;
      let sql = t.defaults[i]!;
      if (v.kind === 'binary') {
        const hex = Buffer.from(v.base64, 'base64').toString('hex');
        sql = ms || mysql ? '0x' + hex : "decode('" + hex + "', 'hex')";
      }
      if (v.kind === 'string') {
        if (mysql && v.value.includes('\\')) stop('MySQL string escape depends on sql_mode');
        sql = (ms ? 'N' : '') + literal(v.value);
      }
      suffix = ' DEFAULT ' + (mysql && storage.startsWith('LONG') ? '(' + sql + ')' : sql);
    }
    return quote(c.name) + ' ' + storage + (c.nullable ? ' NULL' : ' NOT NULL') + suffix;
  }
  function index(t: Table, i: number) {
    const l = t.lookups[i]!;
    return sqlite ? t.createSql[i + 1]!.replace(' IF NOT EXISTS', '') :
      'CREATE ' + (l.unique ? 'UNIQUE ' : '') + 'INDEX ' + quote(l.name) + ' ON ' + quote(t.name) + ' (' + list(l.columns) + ')';
  }
  return {
    quote, definition, index,
    create(t: Table) {
      if (sqlite) return t.createSql[0]!.replace(' IF NOT EXISTS', '');
      const columns = t.columns.map(c => definition(t, c));
      columns.push('PRIMARY KEY (' + list(t.key) + ')');
      return 'CREATE TABLE ' + quote(t.name) + ' (' + columns.join(', ') + ')';
    },
    rename(table: string, before: string, after: string) {
      if (ms) return 'EXEC sp_rename N' + literal(quote(table) + '.' + quote(before)) + ', N' + literal(after) + ", 'COLUMN'";
      return 'ALTER TABLE ' + quote(table) + ' RENAME COLUMN ' + quote(before) + ' TO ' + quote(after);
    },
    dropIndex(table: string, name: string) {
      return 'DROP INDEX ' + quote(name) + (mysql || ms ? ' ON ' + quote(table) : '');
    },
  };
}

// Match on canonical entity and field ids. Reject changes needing a data conversion before emitting any files.
export function migrationSql(db: Target, schema: CanonicalObjectSchema, previous?: CanonicalObjectSchema): string {
  const next = planSqlite(schema), old = previous ? planSqlite(previous) : [];
  const d = dialect(db), q = d.quote;
  const drops: string[] = [], changes: string[] = [], indexes: string[] = [], refs: string[] = [];
  const names = new Set<string>();
  for (const t of old) {
    if (!next.some(n => n.record.qualifiedName === t.record.qualifiedName && n.name === t.name))
      stop('table removed or renamed: ' + t.name);
  }
  for (const t of next) {
    for (const fk of t.foreignKeys) {
      const parent = next.find(x => x.name === fk.table)!;
      const field = t.columns.find(c => c.name === fk.column)!;
      const referenced = parent.columns.find(c => c.name === fk.target)!;
      if (db !== 'sqlite' && JSON.stringify(field.field.type) !== JSON.stringify(referenced.field.type))
        stop(t.name + ': foreign key must match the referenced field type: ' + fk.column);
    }
    for (const name of [t.name, ...t.lookups.map(l => l.name)]) {
      if (names.has(name.toLowerCase())) stop('duplicate table/index name: ' + name);
      names.add(name.toLowerCase());
    }
    const before = old.find(b => b.record.qualifiedName === t.record.qualifiedName);
    if (!before) {
      changes.push(d.create(t));
      if (db !== 'sqlite') for (const fk of t.foreignKeys)
        refs.push('ALTER TABLE ' + q(t.name) + ' ADD FOREIGN KEY (' + q(fk.column) + ') REFERENCES ' + q(fk.table) + ' (' + q(fk.target) + ')');
    } else {
      if (ids(before.key) !== ids(t.key) || JSON.stringify(before.foreignKeys) !== JSON.stringify(t.foreignKeys))
        stop(t.name + ': key or foreign key change requires manual migration');
      for (const c of before.columns) {
        const n = t.columns.find(x => sameSlot(x, c));
        if (!n) stop(t.name + ': removed column ' + c.name);
        if (JSON.stringify(c.split?.delimiters) !== JSON.stringify(n.split?.delimiters) ||
            JSON.stringify(c.split?.inner?.fields.map(f => [f.id, f.type])) !== JSON.stringify(n.split?.inner?.fields.map(f => [f.id, f.type])) ||
            JSON.stringify(c.field.type) !== JSON.stringify(n.field.type) ||
            d.definition(before, c).slice(q(c.name).length) !== d.definition(t, n).slice(q(n.name).length))
          stop(t.name + ': changed type, nullability or default of ' + c.name);
        if (c.name !== n.name) {
          if (before.columns.some(x => x.name.toLowerCase() === n.name.toLowerCase()))
            stop(t.name + ': ambiguous rename to ' + n.name);
          changes.push(d.rename(t.name, c.name, n.name));
        }
      }
      for (const c of t.columns) if (!before.columns.some(x => sameSlot(x, c))) {
        if (!c.nullable && c.field.default.kind !== 'value') stop(t.name + ': missing backfill for ' + c.name);
        changes.push('ALTER TABLE ' + q(t.name) + ' ADD ' + d.definition(t, c));
      }
      for (const l of before.lookups) {
        if (!t.lookups.some(x => x.name === l.name && x.unique === l.unique && ids(x.columns) === ids(l.columns))) {
          if (l.unique && old.some(x => x.foreignKeys.some(f => f.table === t.name && f.target === l.columns[0]?.name)))
            stop('referenced unique index: ' + l.name);
          drops.push(d.dropIndex(t.name, l.name));
        }
      }
    }
    t.lookups.forEach((l, i) => {
      if (!before?.lookups.some(x => x.name === l.name && x.unique === l.unique && ids(x.columns) === ids(l.columns)))
        indexes.push(d.index(t, i));
    });
  }
  const sql = [...drops, ...changes, ...indexes, ...refs];
  return sql.length ? sql.join(';\n') + ';\n' : '';
}
