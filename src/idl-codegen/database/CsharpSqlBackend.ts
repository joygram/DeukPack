import * as path from 'path';
import type { CanonicalObjectSchema } from '../contracts/CanonicalObjectSchema';
import type { StrictTemplateRenderer } from '../backend/StrictTemplateRenderer';
import { projectCsharpEnum, projectCsharpSqlRecord } from '../backend/csharp/CsharpProjector';
import { columnName } from './SqlitePlan';

export function generateCsharpSql(schema: CanonicalObjectSchema, templateRoot: string, renderer: StrictTemplateRenderer, strictProjection = false) {
  const enums = new Map(schema.enums.map(e => [e.qualifiedName, projectCsharpEnum(e)]));
  const records = schema.records.map(source => {
    const record = projectCsharpSqlRecord(source);
    const fields = record.fields.map((field, i) => {
      const raw = source.fields[i]!;
      const name = columnName(raw, source.qualifiedName);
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
      else value = 'throw new NotSupportedException("SQL requires a scalar projection")';
      return {
        name: JSON.stringify(name), columnMember: field.columnMember, required: field.isRequired,
        assignment: value.startsWith('throw ') ? value : `row.${field.memberName} = ${value}`,
      };
    });
    return { full: `global::${record.namespaceName}.${record.recordName}`, fields, namespaceName: record.namespaceName };
  });
  if (!records.length) throw new Error('SQL mapping requires at least one record or entity');
  return [{
    path: 'dp_sql.cs', artifact: 'db-runtime',
    content: renderer.render({ language: 'csharp', templateDir: path.join(templateRoot, 'csharp') },
      { templateFile: 'dp_sql.cs.hbs' }, { namespaceName: records[0]!.namespaceName, records, strictProjection }),
  }];
}
