// The SQLite tables of a schema: one table per `entity`, read from the canonical schema alone
// (SCHEMA_DRIVEN_DIFFUSION "DB 표면"). It knows no language: every language's database backend renders this plan.
import type {
  CanonicalEnum,
  CanonicalField,
  CanonicalObjectSchema,
  CanonicalRecord,
  CanonicalValue,
} from '../contracts/CanonicalObjectSchema';

export type SqliteStorage = 'INTEGER' | 'REAL' | 'TEXT' | 'BLOB';

export interface SqliteColumn {
  readonly field: CanonicalField;
  readonly name: string;
  readonly packed?: PackedColumn;
  readonly split?: SplitColumn;
  readonly storage: SqliteStorage;
  readonly nullable: boolean;
}

export interface SqliteLookup {
  readonly name: string;
  readonly columns: readonly SqliteColumn[];
  readonly unique: boolean;
  readonly selectSql: string;
}

export interface SqliteTable {
  readonly definitions: readonly string[];
  readonly defaults: readonly (string | undefined)[];
  readonly foreignKeys: readonly { column: string; table: string; target: string }[];
  readonly record: CanonicalRecord;
  readonly name: string;
  readonly columns: readonly SqliteColumn[];
  readonly key: readonly SqliteColumn[];
  // the [index] and [unique] groups, in declaration order
  readonly lookups: readonly SqliteLookup[];
  // the table first, then its indexes
  readonly createSql: readonly string[];
  // every column in declaration order, with no WHERE
  readonly selectSql: string;
  readonly orderSql: string;
  readonly findSql: string;
  readonly insertSql: string;
  readonly upsertSql: string;
  readonly deleteSql: string;
}

export class SqlitePlanError extends Error {
  constructor(message: string) {
    super(`[sqlite] ${message}`);
    this.name = 'SqlitePlanError';
  }
}

const quote = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const dotted = (typeName: string): string => typeName.replace(/::/g, '.');

// A tag's argument keeps the quotes of a quoted name ([column:"items#2"]).
const unquoted = (text: string): string => (text.startsWith('"') ? (JSON.parse(text) as string) : text);

interface Tag {
  readonly name: string;
  readonly argument: string;
}

function tagsOf(neutral: readonly string[], allowed: readonly string[], where: string): Tag[] {
  return neutral.flatMap((text) => {
    const at = text.indexOf(':');
    const tag = {
      name: (at < 0 ? text : text.slice(0, at)).trim().toLowerCase(),
      argument: at < 0 ? '' : unquoted(text.slice(at + 1).trim()),
    };
    if (['doc', 'deprecated', 'sensitive', 'redact'].includes(tag.name)) return [];
    if (!allowed.includes(tag.name)) throw new SqlitePlanError(`${where}: tag [${text}] has no meaning here`);
    return [tag];
  });
}

function storageOf(field: CanonicalField, where: string): SqliteStorage {
  const type = field.type;
  switch (type.kind) {
    case 'enum':
      return 'INTEGER';
    case 'logical':
      return type.logical === 'timestamp' ? 'INTEGER' : 'TEXT';
    case 'scalar':
      switch (type.scalar) {
        case 'float':
        case 'double':
          return 'REAL';
        case 'string':
          return 'TEXT';
        case 'binary':
          return 'BLOB';
        case 'uint64':
          throw new SqlitePlanError(`${where}: uint64 does not fit a SQLite integer; use int64`);
        default:
          return 'INTEGER';
      }
    default:
      throw new SqlitePlanError(`${where}: a ${type.kind} is not a column; give it its own entity`);
  }
}

function literalOf(value: CanonicalValue, enums: ReadonlyMap<string, CanonicalEnum>, where: string): string {
  switch (value.kind) {
    case 'bool':
      return value.value ? '1' : '0';
    case 'integer':
    case 'float':
      return value.decimal;
    case 'string':
      return `'${value.value.replace(/'/g, "''")}'`;
    case 'binary':
      return `X'${Buffer.from(value.base64, 'base64').toString('hex')}'`;
    case 'enum': {
      const member = enums.get(dotted(value.typeName))?.values.find((one) => one.name === value.member);
      if (!member) throw new SqlitePlanError(`${where}: default ${value.typeName}.${value.member} is not declared`);
      return member.integer.decimal;
    }
    default:
      throw new SqlitePlanError(`${where}: a ${value.kind} default is not a column value`);
  }
}

function tableName(record: CanonicalRecord): string {
  const named = tagsOf(record.attributes.neutral, ['table'], `entity ${record.name}`);
  if (named.length > 1) throw new SqlitePlanError(`entity ${record.name}: more than one [table:...]`);
  if (named.length === 1 && named[0]!.argument === '') throw new SqlitePlanError(`entity ${record.name}: [table] needs a name`);
  return named[0]?.argument ?? record.name;
}

const FIELD_TAGS = ['key', 'index', 'unique', 'fk', 'column', 'columns', 'split', 'storage'];

export function columnName(field: CanonicalField, where: string): string {
  const named = tagsOf(field.attributes.neutral, FIELD_TAGS, where).filter((tag) => tag.name === 'column');
  if (named.length > 1) throw new SqlitePlanError(`${where}: more than one [column:...]`);
  if (named.length === 1 && named[0]!.argument === '') throw new SqlitePlanError(`${where}: [column] needs a name`);
  return named[0]?.argument ?? field.schemaName;
}

export interface PackedColumn {
  readonly format: 'dpjson' | 'dppack';
  readonly record: CanonicalRecord;
}

export function packedColumn(field: CanonicalField, records: readonly CanonicalRecord[], owner: string): PackedColumn | undefined {
  const where = owner + '.' + field.schemaName;
  const tags = tagsOf(field.attributes.neutral, FIELD_TAGS, where);
  const storage = tags.filter(t => t.name === 'storage');
  if (!storage.length) return;
  const format = storage[0]!.argument;
  const type = field.type;
  if (storage.length !== 1 || (format !== 'dpjson' && format !== 'dppack') || type.kind !== 'record')
    throw new SqlitePlanError(where + ': [storage:dpjson] or [storage:dppack] requires one record');
  if (tags.some(t => !['storage','column'].includes(t.name)) || field.default.kind === 'value')
    throw new SqlitePlanError(where + ': packed records only support [column] and no default');
  const record = records.find(r => dotted(r.qualifiedName) === dotted(type.typeName));
  if (!record || record.declarationKind !== 'record') throw new SqlitePlanError(where + ': expected a record payload');
  return {format, record};
}

export interface SplitColumn {
  readonly names: string[];
  readonly delimiters: string[];
  readonly inner?: CanonicalRecord;
  readonly slot: number;
}

export function splitColumn(field: CanonicalField, records: readonly CanonicalRecord[], owner: string) {
  const where = owner + '.' + field.schemaName;
  const tags = tagsOf(field.attributes.neutral, FIELD_TAGS, where);
  const splits = tags.filter(t => t.name === 'split');
  const groups = tags.filter(t => t.name === 'columns');
  const list = field.type.kind === 'list';
  const element = field.type.kind === 'list' ? field.type.element : field.type;
  if (!list && element.kind !== 'record') {
    if (splits.length || groups.length) throw new SqlitePlanError(where + ': split requires a list or record');
    return undefined;
  }
  if (splits.length !== 1 || !splits[0]!.argument)
    throw new SqlitePlanError(where + ': a ' + field.type.kind + ' is not a column without [split]');
  if (groups.length > 1 || (groups.length && (!list || tags.some(t => t.name === 'column'))))
    throw new SqlitePlanError(where + ': [columns] requires one list without [column]');
  if (tags.some(t => ['key','fk','index','unique'].includes(t.name)) || field.default.kind === 'value')
    throw new SqlitePlanError(where + ': split fields cannot have keys, indexes or defaults');
  const names = groups.length ? groups[0]!.argument.split(',').map(n => n.trim()) : [columnName(field, where)];
  if (names.some(n => !n || /[\0\r\n]/.test(n)) || new Set(names.map(n => n.toLowerCase())).size !== names.length)
    throw new SqlitePlanError(where + ': invalid or duplicate column');
  const delimiters = Array.from(splits[0]!.argument);
  if (delimiters.length !== (list && element.kind === 'record' ? 2 : 1) ||
      new Set(delimiters).size !== delimiters.length || delimiters.some(d => /[\s\0]/.test(d)))
    throw new SqlitePlanError(where + ': use one distinct non-space delimiter per level');
  const inner = element.kind === 'record' ? records.find(r => dotted(r.qualifiedName) === dotted(element.typeName)) : undefined;
  const types = inner ? inner.fields.map(f => f.type) : [element];
  if (!types.length || types.some(t => t.kind !== 'scalar' || t.scalar === 'binary'))
    throw new SqlitePlanError(where + ': split supports scalar values and flat scalar records only');
  return { names, delimiters, ...(inner ? {inner} : {}) };
}

function keyNames(record: CanonicalRecord): readonly string[] {
  const where = `entity ${record.name}`;
  const tagged = record.fields
    .filter((field) => tagsOf(field.attributes.neutral, FIELD_TAGS, `${where} field ${field.schemaName}`).some((tag) => tag.name === 'key'))
    .map((field) => field.schemaName);
  if (tagged.length > 0 && record.keyFieldNames.length > 0) {
    throw new SqlitePlanError(`${where}: its key is declared twice, by [key] and by the key annotation`);
  }
  const names = tagged.length > 0 ? tagged : record.keyFieldNames;
  if (names.length === 0) throw new SqlitePlanError(`${where}: no [key] field`);
  if (new Set(names).size !== names.length) throw new SqlitePlanError(`${where}: duplicate key field`);
  return names;
}

function planTable(
  records: readonly CanonicalRecord[],
  record: CanonicalRecord,
  entities: ReadonlyMap<string, CanonicalRecord>,
  enums: ReadonlyMap<string, CanonicalEnum>,
): SqliteTable {
  const where = `entity ${record.name}`;
  const name = tableName(record);
  const columns = record.fields.flatMap((field): SqliteColumn[] => {
    const packed = packedColumn(field, records, where);
    if (packed) return [{field, packed, name: columnName(field, where),
      storage: packed.format === 'dpjson' ? 'TEXT' : 'BLOB', nullable: field.cardinality === 'optional'}];
    const split = splitColumn(field, records, where);
    if (split) return split.names.map((name, slot) => ({
      field, name, split: {...split, slot}, storage: 'TEXT', nullable: split.names.length > 1 || field.cardinality === 'optional',
    }));
    return [{field, name: columnName(field, where), storage: storageOf(field, where),
      nullable: field.cardinality === 'optional'}];
  });
  const folded = new Set<string>();
  for (const column of columns) {
    // SQLite column names ignore case
    if (folded.has(column.name.toLowerCase())) throw new SqlitePlanError(`${where}: two columns named ${column.name}`);
    folded.add(column.name.toLowerCase());
  }
  const key = keyNames(record).map((one) => columns.find((column) => column.field.schemaName === one)!);
  for (const column of key) {
    if (column.split || column.packed) throw new SqlitePlanError(where + ': a structured field cannot be a key');
    if (column.nullable) throw new SqlitePlanError(`${where} field ${column.name}: a key is not optional`);
    if (column.storage === 'REAL' || column.storage === 'BLOB') {
      throw new SqlitePlanError(`${where} field ${column.name}: a key is an integer, an enum or a string`);
    }
  }

  // one group per [index] / [unique]; fields that share a name are one index over several columns
  const groups = new Map<string, { name: string; unique: boolean; columns: SqliteColumn[] }>();
  const references: string[] = [];
  const foreignKeys: { column: string; table: string; target: string }[] = [];
  for (const column of columns) {
    const at = `${where} field ${column.name}`;
    for (const tag of tagsOf(column.field.attributes.neutral, FIELD_TAGS, at)) {
      if (tag.name === 'key' && tag.argument !== '') throw new SqlitePlanError(`${at}: [key] takes no argument`);
      if (tag.name === 'index' || tag.name === 'unique') {
        const groupName = tag.argument || column.field.schemaName;
        const group = groups.get(groupName) ?? { name: groupName, unique: tag.name === 'unique', columns: [] };
        if (group.unique !== (tag.name === 'unique')) throw new SqlitePlanError(`${at}: ${groupName} is both [index] and [unique]`);
        if (group.columns.includes(column)) throw new SqlitePlanError(`${at}: index ${groupName} is declared twice`);
        group.columns.push(column);
        groups.set(groupName, group);
      }
      if (tag.name === 'fk') {
        const dot = tag.argument.lastIndexOf('.');
        const named = tag.argument.slice(0, dot);
        const target = entities.get(named) ?? entities.get([...record.namespace, named].join('.'));
        const targetField = target?.fields.find((field) => field.schemaName === tag.argument.slice(dot + 1));
        if (dot <= 0 || !target || !targetField) {
          throw new SqlitePlanError(`${at}: [fk:${tag.argument}] names no field of an entity (use [fk:Entity.field])`);
        }
        const targetKey = keyNames(target);
        const alone = targetKey.length === 1 && targetKey[0] === targetField.schemaName;
        const uniqueAlone = targetField.attributes.neutral.some((text) => text.trim().toLowerCase() === 'unique');
        if (!alone && !uniqueAlone) throw new SqlitePlanError(`${at}: ${tag.argument} is neither the whole key nor [unique]`);
        if (storageOf(targetField, at) !== column.storage) throw new SqlitePlanError(`${at}: ${tag.argument} is of another type`);
        const fk = { column: column.name, table: tableName(target), target: columnName(targetField, at) };
        foreignKeys.push(fk);
        references.push(`FOREIGN KEY (${quote(fk.column)}) REFERENCES ${quote(fk.table)} (${quote(fk.target)})`);
      }
    }
  }

  const list = (some: readonly SqliteColumn[]): string => some.map((column) => quote(column.name)).join(', ');
  const match = (some: readonly SqliteColumn[]): string =>
    some.map((column, index) => `${quote(column.name)} = ?${index + 1}`).join(' AND ');
  const defaults = columns.map((column) => {
    const value = column.field.default;
    return value.kind === 'value' ? literalOf(value.value, enums, `${where} field ${column.name}`) : undefined;
  });
  const definitions = columns.map((column, i) => {
    return [
      `${quote(column.name)} ${column.storage}`,
      ...(column.nullable ? [] : ['NOT NULL']),
      ...(defaults[i] !== undefined ? [`DEFAULT ${defaults[i]}`] : []),
    ].join(' ');
  });
  const selectSql = `SELECT ${list(columns)} FROM ${quote(name)}`;
  const orderSql = ` ORDER BY ${list(key)}`;
  const insertSql = `INSERT INTO ${quote(name)} (${list(columns)}) VALUES (${columns.map((_one, index) => `?${index + 1}`).join(', ')})`;
  const rest = columns.filter((column) => !key.includes(column));
  const seen = new Set<string>();
  // Entity annotations preserve access order independently of row layout and field IDs.
  for (const [annotation, raw] of Object.entries(record.lookupAnnotations ?? {})) {
    const match = /^(index|unique)_([A-Za-z_][A-Za-z0-9_]*)$/.exec(annotation);
    if (!match) throw new SqlitePlanError(`${where}: invalid lookup annotation ${annotation}`);
    const groupName = match[2]!;
    if (groups.has(groupName)) throw new SqlitePlanError(`${where}: duplicate lookup ${groupName}`);
    const seenColumns = new Set<string>();
    const ordered = raw.split(',').map(part => {
      const field = part.trim();
      const column = columns.find(one => one.field.schemaName === field);
      if (!column || column.split || column.packed || seenColumns.has(field))
        throw new SqlitePlanError(`${where}: invalid ${annotation} field ${field}`);
      seenColumns.add(field);
      return column;
    });
    groups.set(groupName, { name: groupName, unique: match[1] === 'unique', columns: ordered });
  }
  const lookups = [...groups.values()].map((group): SqliteLookup => {
    const id = group.columns.map((column) => column.name).join(',');
    if (seen.has(id)) throw new SqlitePlanError(`${where}: two indexes over (${id})`);
    seen.add(id);
    return {
      name: `${name}_${group.name}`,
      columns: group.columns,
      unique: group.unique,
      selectSql: `${selectSql} WHERE ${match(group.columns)}${group.unique ? '' : orderSql}`,
    };
  });
  return {
    definitions,
    defaults,
    foreignKeys,
    record,
    name,
    columns,
    key,
    lookups,
    createSql: [
      // STRICT: a column holds the declared type and nothing else, so a typed read cannot meet another one
      `CREATE TABLE IF NOT EXISTS ${quote(name)} (${[...definitions, `PRIMARY KEY (${list(key)})`, ...references].join(', ')}) STRICT`,
      ...lookups.map(
        (group) =>
          `CREATE ${group.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${quote(group.name)} ON ${quote(name)} (${list(group.columns)})`,
      ),
    ],
    selectSql,
    orderSql,
    findSql: `${selectSql} WHERE ${match(key)}`,
    insertSql,
    upsertSql: `${insertSql} ON CONFLICT (${list(key)}) DO ${
      rest.length === 0 ? 'NOTHING' : `UPDATE SET ${rest.map((column) => `${quote(column.name)} = excluded.${quote(column.name)}`).join(', ')}`
    }`,
    deleteSql: `DELETE FROM ${quote(name)} WHERE ${match(key)}`,
  };
}

export function planSqlite(schema: CanonicalObjectSchema, tableNames?: readonly string[]): readonly SqliteTable[] {
  const records = schema.records.filter((record) => record.declarationKind === 'entity');
  if (records.length === 0) throw new SqlitePlanError('the schema declares no entity');
  const entities = new Map(records.map((record) => [record.qualifiedName, record] as const));
  const enums = new Map(schema.enums.map((one) => [one.qualifiedName, one] as const));
  const selected = tableNames === undefined ? records : records.filter(record => tableNames.includes(tableName(record)));
  for (const name of tableNames ?? []) {
    if (!selected.some(record => tableName(record) === name))
      throw new SqlitePlanError('the schema does not declare table ' + name);
  }
  const tables = selected.map((record) => planTable(schema.records, record, entities, enums));
  const owner = new Map<string, string>();
  for (const table of tables) {
    const id = table.name.toLowerCase();
    const taken = owner.get(id);
    if (taken !== undefined) throw new SqlitePlanError(`${taken} and ${table.record.qualifiedName} are both table ${table.name}`);
    owner.set(id, table.record.qualifiedName);
  }
  return tables;
}
