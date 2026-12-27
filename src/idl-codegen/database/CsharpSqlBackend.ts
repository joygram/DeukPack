import * as path from 'path';
import type { CanonicalObjectSchema, CanonicalType } from '../contracts/CanonicalObjectSchema';
import type { StrictTemplateRenderer } from '../backend/StrictTemplateRenderer';
import { validateCsharpName, projectCsharpEnum, projectCsharpRecord, projectCsharpSqlRecord } from '../backend/csharp/CsharpProjector';
import { columnName, splitColumn, packedColumn } from './SqlitePlan';

// The schema is already flattened for inheritance. Only field references
// make a record an inner value instead of a final SQL result.
export function sqlResultRecords(schema: CanonicalObjectSchema) {
  const nested = new Set<string>();
  function visit(type: CanonicalType): void {
    switch (type.kind) {
      case 'record': nested.add(type.typeName.replace(/::/g, '.')); break;
      case 'list': case 'set': visit(type.element); break;
      case 'map': visit(type.key); visit(type.value); break;
    }
  }
  for (const record of schema.records) for (const field of record.fields) visit(field.type);
  return new Set(schema.records.filter(r => !nested.has(r.qualifiedName)));
}

export function generateCsharpSql(schema: CanonicalObjectSchema, templateRoot: string, renderer: StrictTemplateRenderer, strictProjection = false) {
  const enums = new Map(schema.enums.map(e => [e.qualifiedName, projectCsharpEnum(e)]));
  const roots = sqlResultRecords(schema);
  let hasPackedColumns = false;
  const records = schema.records.filter(r => roots.has(r)).map(source => {
    const record = projectCsharpSqlRecord(source);
    const fields = record.fields.flatMap((field, i) => {
      const raw = source.fields[i]!;
      const name = columnName(raw, source.qualifiedName);
      if (name !== raw.schemaName) validateCsharpName(name, source.qualifiedName);
      const packed = packedColumn(raw, schema.records, source.qualifiedName);
      if (packed) {
        hasPackedColumns = true;
        const bytes = packed.format === 'dpjson' ? 'System.Text.Encoding.UTF8.GetBytes((string)v)' : '(byte[])v';
        return {name: JSON.stringify(name), columnMember: field.columnMember,
          required: field.isRequired, grouped: false,
          assignment: `row.${field.memberName} = ${field.declaredType}Codec.Unpack(${bytes}, "${packed.format}")`};
      }
      const split = splitColumn(raw, schema.records, source.qualifiedName);
      if (split) {
        for (const column of split.names) validateCsharpName(column, source.qualifiedName);
        const inner = split.inner && projectCsharpSqlRecord(split.inner);
        const list = raw.type.kind === 'list';
        const item = list ? field.element! : field;
        const convert = (type: string, text: string) => {
          if (type === 'string') return text;
          if (type === 'bool') return text + ' switch { "1" => true, "0" => false, _ => bool.Parse(' + text + ') }';
          return type + '.Parse(' + text + ', CultureInfo.InvariantCulture)';
        };
        const parse = inner
          ? 'var parts = token.Split(' + JSON.stringify(split.delimiters[split.delimiters.length - 1]) + ', StringSplitOptions.TrimEntries); ' +
            'if (parts.Length != ' + inner.fields.length + ') throw new FormatException(); '
          : '';
        const value = inner
          ? 'new ' + item.declaredType + ' { ' + inner.fields.map((f,j) =>
            f.memberName + ' = ' + convert(f.declaredType, 'parts[' + j + ']')).join(', ') + ' }'
          : convert(item.declaredType, 'token');
        const member = 'row.' + field.memberName;
        const assignment = list
          ? '{ var items = ' + member + ' ?? new(); foreach (var token in ((string)v).Split(' +
            JSON.stringify(split.delimiters[0]) + ', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)) { ' +
            parse + 'items.Add(' + value + '); } ' + member + ' = items; }'
          : '{ var token = ((string)v).Trim(); ' + (field.isRequired ? 'if (token.Length == 0) throw new FormatException(); ' :
            'if (token.Length == 0) return; ') + parse + member + ' = ' + value + '; }';
        return split.names.map(name => ({name: JSON.stringify(name), columnMember: field.columnMember,
          required: field.isRequired && split.names.length === 1, assignment, grouped: split.names.length > 1}));
      }
      const type = field.declaredType;
      let value: string;
      if (raw.type.kind === 'enum') {
        const e = enums.get(raw.type.typeName.replace(/::/g, '.'))!;
        const full = `global::${e.namespaceName}.${e.enumName}`;
        const arms = e.members.map(m => `${JSON.stringify(m.schemaName)} => ${full}.${m.memberName}`);
        value = `v is string s ? s switch { ${arms.join(', ')}, _ => throw new InvalidCastException() } : (${full})checked((int)Integer(v))`;
      } else if (field.isInteger || field.isBigint) value = `checked((${type})Integer(v))`;
      else if (field.isBool) value = 'v is bool b ? b : Integer(v) switch { 0 => false, 1 => true, _ => throw new InvalidCastException() }';
      else if (field.isFloat) value = type === 'float' ? 'Single(v)' : 'Number(v)';
      else if (field.isString || field.isBinary) value = `(${type})v`;
      else throw Error(source.qualifiedName + '.' + raw.schemaName + ': unsupported SQL projection');
      return {
        name: JSON.stringify(name), columnMember: field.columnMember, required: field.isRequired,
        grouped: false, assignment: `row.${field.memberName} = ${value}`,
      };
    });
    if (new Set(fields.map(f => f.name.toLowerCase())).size !== fields.length)
      throw Error(source.qualifiedName + ': duplicate SQL column');
    return { full: `global::${record.namespaceName}.${record.recordName}`, fields, namespaceName: record.namespaceName };
  });
  if (!records.length) throw new Error('SQL mapping requires at least one record or entity');
  return [{
    path: 'dp_sql.cs', artifact: 'db-runtime',
    content: renderer.render({ language: 'csharp', templateDir: path.join(templateRoot, 'csharp') },
      { templateFile: 'dp_sql.cs.hbs' }, { namespaceName: projectCsharpRecord(schema.records[0]!).namespaceName, records, strictProjection, packed: hasPackedColumns, grouped: records.some(r => r.fields.some(f => f.grouped)) }),
  }];
}
