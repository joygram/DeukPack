// Schema extraction: existing sources (JSON Schema, JSON samples, TypeScript, pydantic) → one intermediate form → .deuk text.
import { toPascalCase } from '../idl-codegen/lang/NamingConvention';

export type Scalar = 'bool' | 'int32' | 'int64' | 'float' | 'double' | 'string' | 'binary';

export type TypeRef =
  | { readonly kind: 'scalar'; readonly name: Scalar }
  | { readonly kind: 'list'; readonly of: TypeRef }
  | { readonly kind: 'map'; readonly key: TypeRef; readonly value: TypeRef }
  | { readonly kind: 'ref'; readonly name: string };

export interface InferField {
  name: string;
  type: TypeRef;
  optional: boolean;
  /** a choice the extractor made that a person should look at; emitted as `// infer:` */
  note?: string;
}

export interface InferRecord {
  readonly name: string;
  readonly fields: InferField[];
  readonly from: string;
}

export interface InferEnum {
  readonly name: string;
  readonly members: { readonly name: string; readonly value: number }[];
  readonly from: string;
  note?: string;
}

export interface InferSchema {
  readonly records: InferRecord[];
  readonly enums: InferEnum[];
}

export const scalar = (name: Scalar): TypeRef => ({ kind: 'scalar', name });

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** a source key as a .deuk identifier; the note says when the key had to change */
export function fieldIdent(key: string): { name: string; note?: string } {
  if (IDENT.test(key)) return { name: key };
  let name = key.replace(/[^A-Za-z0-9_]/g, '_');
  if (!/^[A-Za-z_]/.test(name)) name = `f_${name}`;
  return { name, note: `source key "${key}" renamed; dpjson uses the field name` };
}

export function typeIdent(raw: string): string {
  const name = toPascalCase(raw.replace(/[^A-Za-z0-9_]+/g, ' ').trim());
  if (!name) throw new Error(`cannot name a type from "${raw}"`);
  return /^[0-9]/.test(name) ? `T${name}` : name;
}

export function sameType(a: TypeRef, b: TypeRef): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function typeText(type: TypeRef): string {
  switch (type.kind) {
    case 'scalar': return type.name;
    case 'ref': return type.name;
    case 'list': return `list<${typeText(type.of)}>`;
    case 'map': return `map<${typeText(type.key)}, ${typeText(type.value)}>`;
  }
}

/** merge schemas from several sources; one name = one definition (identical duplicates collapse) */
export function mergeSchemas(parts: readonly InferSchema[]): InferSchema {
  const records = new Map<string, InferRecord>();
  const enums = new Map<string, InferEnum>();
  for (const part of parts) {
    for (const one of part.records) {
      const seen = records.get(one.name) ?? enums.get(one.name);
      if (seen && JSON.stringify((seen as InferRecord).fields) !== JSON.stringify(one.fields)) {
        throw new Error(`type ${one.name} is defined differently in ${seen.from} and ${one.from}; rename one`);
      }
      records.set(one.name, one);
    }
    for (const one of part.enums) {
      const seen = enums.get(one.name) ?? records.get(one.name);
      if (seen && JSON.stringify((seen as InferEnum).members) !== JSON.stringify(one.members)) {
        throw new Error(`type ${one.name} is defined differently in ${seen.from} and ${one.from}; rename one`);
      }
      enums.set(one.name, one);
    }
  }
  return { records: [...records.values()], enums: [...enums.values()] };
}

/** .deuk text. Field numbers = declaration order; collections carry no presence (empty = absent) */
export function emitDeuk(schema: InferSchema, namespace: string, sources: readonly string[]): string {
  const known = new Set([...schema.records.map((one) => one.name), ...schema.enums.map((one) => one.name)]);
  const lines: string[] = [
    `// written by deukpack schema from ${sources.join(', ')}`,
    '// review the `// infer:` lines, then keep this file as the source of truth',
    '',
    `namespace ${namespace}`,
  ];
  for (const one of schema.enums) {
    lines.push('');
    if (one.note) lines.push(`// infer: ${one.note}`);
    lines.push(`enum ${one.name} {`);
    for (const member of one.members) lines.push(`  ${member.name} = ${member.value}`);
    lines.push('}');
  }
  for (const one of schema.records) {
    lines.push('');
    lines.push(`record ${one.name} {`);
    one.fields.forEach((field, at) => {
      const refs = referenced(field.type);
      for (const name of refs) if (!known.has(name)) throw new Error(`${one.name}.${field.name} refers to ${name}, which no source defines`);
      if (field.note) lines.push(`  // infer: ${field.note}`);
      const collection = field.type.kind === 'list' || field.type.kind === 'map';
      const presence = collection ? 'required' : field.optional ? 'optional' : 'required';
      lines.push(`  ${at + 1}> ${presence} ${typeText(field.type)} ${field.name}`);
    });
    lines.push('}');
  }
  return `${lines.join('\n')}\n`;
}

function referenced(type: TypeRef): string[] {
  switch (type.kind) {
    case 'scalar': return [];
    case 'ref': return [type.name];
    case 'list': return referenced(type.of);
    case 'map': return [...referenced(type.key), ...referenced(type.value)];
  }
}
