import type { CanonicalObjectSchema, CanonicalType } from './CanonicalObjectSchema';

function signature(t: CanonicalType): string {
  switch (t.kind) {
    case 'scalar': return t.scalar;
    case 'logical': return t.logical;
    case 'record': case 'enum': return t.kind + ':' + t.typeName.replace(/::/g, '.');
    case 'list': case 'set': return t.kind + '(' + signature(t.element) + ')';
    case 'map': return 'map(' + signature(t.key) + ',' + signature(t.value) + ')';
  }
}

// Resolve ownership once, before a language maps different schema types to the same native type.
export function objectTransfers(schema: CanonicalObjectSchema) {
  const byName = new Map(schema.records.map(r => [r.qualifiedName, r]));
  const plans = new Map<string, { root: string; keys: Map<number, string> }>();
  function plan(name: string): { root: string; keys: Map<number, string> } {
    const cached = plans.get(name);
    if (cached) return cached;
    const record = byName.get(name);
    if (!record) throw new Error('Unknown transfer schema ' + name);
    const parent = record.parent ? plan(record.parent) : undefined;
    const keys = new Map(parent?.keys);
    for (const field of record.fields) {
      if (!keys.has(field.id)) keys.set(field.id, name + '#' + field.id + ':' + signature(field.type));
    }
    const value = { root: parent?.root ?? name, keys };
    plans.set(name, value);
    return value;
  }
  function project<T extends { qualifiedName: string; fields: readonly { id: number }[] }>(context: T) {
    const { root, keys } = plan(context.qualifiedName);
    return { ...context, transferRoot: root, fields: context.fields.map(f => ({ ...f, transferKey: keys.get(f.id)! })) };
  }
  const families = new Map<string, number[]>();
  schema.records.forEach((record, index) => {
    const { root } = plan(record.qualifiedName);
    const family = families.get(root) ?? [];
    family.push(index);
    families.set(root, family);
  });
  function sources(name: string) {
    const target = plan(name);
    return families.get(target.root)!.map(index => {
      const record = schema.records[index]!;
      const source = plan(record.qualifiedName);
      const fields = record.fields.filter(f => source.keys.get(f.id) === target.keys.get(f.id));
      return { index, record, fields };
    });
  }
  return { project, sources };
}
