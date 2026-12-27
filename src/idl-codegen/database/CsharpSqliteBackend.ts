// The SQLite plan as typed C#: `<Entity>Table` per entity, one file per namespace, and the driver they call.
import * as path from 'path';
import type { CanonicalObjectSchema } from '../contracts/CanonicalObjectSchema';
import type { StrictTemplateRenderer } from '../backend/StrictTemplateRenderer';
import type { CsharpFieldContext } from '../backend/csharp/CsharpContext';
import { projectCsharpRecord } from '../backend/csharp/CsharpProjector';
import { toCamelCase } from '../lang/NamingConvention';
import { planSqlite, SqlitePlanError, type SqliteColumn, type SqliteTable } from './SqlitePlan';

// The name DllImport asks for: the library SQLitePCLRaw and Microsoft.Data.Sqlite ship.
export const DEFAULT_SQLITE_LIBRARY = 'e_sqlite3';

// Names the generated methods use themselves.
const TAKEN_PARAMETERS = new Set(['db', 'row', 'rows']);

function parameterNameOf(schemaName: string): string {
  const name = toCamelCase(schemaName);
  return `@${name}${TAKEN_PARAMETERS.has(name) ? 'Value' : ''}`;
}

function columnContext(field: CsharpFieldContext, column: SqliteColumn, index: number) {
  return {
    memberName: field.memberName,
    packed: !!column.packed,
    json: column.packed?.format === 'dpjson',
    format: column.packed?.format ?? '',
    parameterName: parameterNameOf(field.schemaName),
    declaredType: field.declaredType,
    index,
    bindIndex: index + 1,
    nullable: column.nullable,
    isBool: field.isBool,
    isEnum: field.isEnum,
    isWhole: field.isInteger,
    isLong: field.isBigint,
    isFloat: field.isFloat,
    isText: field.isString,
    isBlob: field.isBinary,
  };
}

function tableContext(table: SqliteTable) {
  if (table.columns.some(c => c.split)) throw new SqlitePlanError(
    table.name + ': split is a read-only projection. Use --database sql or a packed record for native writes.');
  const record = projectCsharpRecord(table.record);
  const fieldOf = (column: SqliteColumn): CsharpFieldContext => record.fields[table.columns.indexOf(column)]!;
  const parameters = (columns: readonly SqliteColumn[]) =>
    columns.map((column, index) => columnContext(fieldOf(column), { ...column, nullable: false }, index));
  const text = (sql: string): string => JSON.stringify(sql);
  return {
    recordName: record.recordName,
    tableClass: `${record.recordName}Table`,
    namespaceName: record.namespaceName,
    nameLiteral: text(table.name),
    columns: table.columns.map((column, index) => columnContext(fieldOf(column), column, index)),
    key: parameters(table.key),
    lookups: table.lookups.map((lookup) => ({
      methodName: `By${lookup.columns.map((column) => fieldOf(column).memberName).join('')}`,
      unique: lookup.unique,
      sql: text(lookup.selectSql),
      parameters: parameters(lookup.columns),
    })),
    createSql: table.createSql.map(text),
    selectSql: text(table.selectSql),
    orderSql: text(table.orderSql),
    findSql: text(table.findSql),
    insertSql: text(table.insertSql),
    upsertSql: text(table.upsertSql),
    deleteSql: text(table.deleteSql),
  };
}

export function generateCsharpSqlite(
  schema: CanonicalObjectSchema,
  templateRoot: string,
  renderer: StrictTemplateRenderer,
  library: string = DEFAULT_SQLITE_LIBRARY,
): { artifact: string; path: string; content: string }[] {
  const manifest = { language: 'csharp', templateDir: path.join(templateRoot, 'csharp') };
  const tables = planSqlite(schema);
  const sharedNamespace = projectCsharpRecord(schema.records[0]!).namespaceName;
  const declared = new Set(schema.records.map((record) => {
    const one = projectCsharpRecord(record);
    return `${one.namespaceName}.${one.recordName}`;
  }));
  const modules = new Map<string, ReturnType<typeof tableContext>[]>();
  for (const table of tables) {
    const context = tableContext(table);
    const id = `${context.namespaceName}.${context.tableClass}`;
    if (declared.has(id)) throw new SqlitePlanError(`${table.record.qualifiedName}: its table class ${id} is a declared record`);
    modules.set(table.record.sourceModule, [...(modules.get(table.record.sourceModule) ?? []), context]);
  }
  return [
    {
      artifact: 'db-runtime',
      path: 'dp_sqlite.cs',
      content: renderer.render(manifest, { templateFile: 'dp_sqlite.cs.hbs' }, {
        namespaceName: sharedNamespace,
        libraryLiteral: JSON.stringify(library),
      }),
    },
    ...[...modules].map(([module, entities]) => ({
      artifact: 'db-tables',
      path: `${module}.sqlite.cs`,
      content: renderer.render(manifest, { templateFile: 'db_sqlite.cs.hbs' }, {
        namespaceName: entities[0]!.namespaceName,
        sharedNamespace,
        tables: entities,
      }),
    })),
  ];
}
