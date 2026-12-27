import * as path from 'path';
import type { CanonicalObjectSchema } from '../contracts/CanonicalObjectSchema';
import type { StrictTemplateRenderer } from '../backend/StrictTemplateRenderer';
import { projectPythonRecord } from '../backend/python/PythonProjector';
import { splitColumn } from './SqlitePlan';

// A CSV reader owns quoting and headers. This adapter consumes one already parsed mapping.
export function pythonCells(schema: CanonicalObjectSchema, root: string, renderer: StrictTemplateRenderer) {
  const imports = new Set<string>();
  const readers = schema.records.flatMap(record => {
    const fields = record.fields.flatMap((field, i) => {
      if (!field.attributes.neutral.some(t => /^(columns|split):/i.test(t))) return [];
      const split = splitColumn(field, schema.records, record.qualifiedName)!;
      const projected = projectPythonRecord(record);
      const inner = split.inner && projectPythonRecord(split.inner);
      if (inner) imports.add(inner.sourceModule);
      const types = split.inner?.fields.map(f => f.type) ??
        [field.type.kind === 'list' ? field.type.element : field.type];
      const kinds = types.map(t => {
        if (t.kind !== 'scalar') throw Error('expected scalar cell');
        return t.scalar;
      });
      return [{ member: projected.fields[i]!.memberName, names: JSON.stringify(split.names),
        list: field.type.kind === 'list', required: field.cardinality === 'required',
        sep: JSON.stringify(split.delimiters[0]), sub: JSON.stringify(split.delimiters[split.delimiters.length - 1]),
        kinds: JSON.stringify(kinds), inner: inner ? '_' + inner.sourceModule + '.' + inner.recordName : 'None',
        members: JSON.stringify(inner?.fields.map(f => f.memberName) ?? []) }];
    });
    if (!fields.length) return [];
    const model = projectPythonRecord(record);
    imports.add(model.sourceModule);
    return [{fields, model: '_' + model.sourceModule + '.' + model.recordName}];
  });
  if (!readers.length) return [];
  return [{artifact:'csv-adapter', path:'dp_cells.py', content:renderer.render(
    {language:'python',templateDir:path.join(root,'python')}, {templateFile:'dp_cells.py.hbs'},
    {readers, imports:[...imports]})}];
}
