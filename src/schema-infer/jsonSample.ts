// JSON samples → intermediate form. Every sample is one instance of the root record.
// A key present in every instance = required; missing somewhere or null = optional.
// Conflicting kinds at one path fail here (no guessed fallback).
import { fieldIdent, scalar, typeIdent, type InferField, type InferRecord, type InferSchema, type TypeRef } from './model';

type Shape =
  | { kind: 'bool' | 'float' | 'string' | 'unknown' }
  | { kind: 'int'; wide: boolean }
  | { kind: 'list'; of: Shape }
  | { kind: 'object'; keys: Map<string, { shape: Shape; seen: number; nulls: number }>; count: number };

export function fromJsonSamples(samples: readonly unknown[], rootName: string, from: string): InferSchema {
  if (samples.length === 0) throw new Error(`${from}: no samples`);
  let root: Shape = { kind: 'unknown' };
  for (const one of samples) {
    if (typeof one !== 'object' || one === null || Array.isArray(one)) throw new Error(`${from}: each sample must be a JSON object`);
    root = merge(root, shapeOf(one), '$', from);
  }
  const records: InferRecord[] = [];
  const declare = (shape: Extract<Shape, { kind: 'object' }>, name: string, path: string): string => {
    const taken = records.find((one) => one.name === name);
    if (taken) throw new Error(`${from}: two different objects would both be named ${name} (at ${path}); rename one in the output`);
    const fields: InferField[] = [];
    records.push({ name, fields, from });
    for (const [key, slot] of shape.keys) {
      const ident = fieldIdent(key);
      const told = typeFor(slot.shape, `${name} ${key}`, `${path}.${key}`);
      const optional = slot.seen < shape.count || slot.nulls > 0;
      const note = [ident.note, told.note].filter(Boolean).join('; ');
      fields.push({ name: ident.name, type: told.type, optional, ...(note ? { note } : {}) });
    }
    return name;
  };
  const typeFor = (shape: Shape, name: string, path: string): { type: TypeRef; note?: string } => {
    switch (shape.kind) {
      case 'bool': return { type: scalar('bool') };
      case 'int': return shape.wide
        ? { type: scalar('int64'), note: 'samples exceed int32; dpjson writes int64 as a string' }
        : { type: scalar('int32'), note: 'samples fit int32; widen to int64 if real values can be larger' };
      case 'float': return { type: scalar('double') };
      case 'string': return { type: scalar('string') };
      case 'unknown': return { type: scalar('string'), note: `only null or empty seen at ${path}; type is a guess` };
      case 'list': {
        // items → Item, entries → Entry; otherwise "<name> item"
        const single = /ies$/i.test(name) ? name.replace(/ies$/i, 'y') : /[^s]s$/i.test(name) ? name.slice(0, -1) : `${name} item`;
        const item = typeFor(shape.of, single, `${path}[]`);
        return { type: { kind: 'list', of: item.type }, ...(item.note ? { note: item.note } : {}) };
      }
      case 'object': return { type: { kind: 'ref', name: declare(shape, typeIdent(name), path) } };
    }
  };
  declare(root as Extract<Shape, { kind: 'object' }>, typeIdent(rootName), '$');
  return { records, enums: [] };
}

function shapeOf(value: unknown): Shape {
  if (value === null) return { kind: 'unknown' };
  if (typeof value === 'boolean') return { kind: 'bool' };
  if (typeof value === 'number') return Number.isInteger(value) ? { kind: 'int', wide: value < -2147483648 || value > 2147483647 } : { kind: 'float' };
  if (typeof value === 'string') return { kind: 'string' };
  if (Array.isArray(value)) return { kind: 'list', of: value.map(shapeOf).reduce<Shape>((a, b) => merge(a, b, '[]', 'sample'), { kind: 'unknown' }) };
  const keys = new Map<string, { shape: Shape; seen: number; nulls: number }>();
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) keys.set(key, { shape: shapeOf(inner), seen: 1, nulls: inner === null ? 1 : 0 });
  return { kind: 'object', keys, count: 1 };
}

function merge(a: Shape, b: Shape, path: string, from: string): Shape {
  if (a.kind === 'unknown') return b;
  if (b.kind === 'unknown') return a;
  if ((a.kind === 'int' && b.kind === 'float') || (a.kind === 'float' && b.kind === 'int')) return { kind: 'float' };
  if (a.kind === 'int' && b.kind === 'int') return { kind: 'int', wide: a.wide || b.wide };
  if (a.kind !== b.kind) throw new Error(`${from}: ${path} is ${a.kind} in one sample and ${b.kind} in another; .deuk needs one type`);
  if (a.kind === 'list' && b.kind === 'list') return { kind: 'list', of: merge(a.of, b.of, `${path}[]`, from) };
  if (a.kind === 'object' && b.kind === 'object') {
    const keys = new Map(a.keys);
    for (const [key, slot] of b.keys) {
      const had = keys.get(key);
      keys.set(key, had ? { shape: merge(had.shape, slot.shape, `${path}.${key}`, from), seen: had.seen + slot.seen, nulls: had.nulls + slot.nulls } : slot);
    }
    return { kind: 'object', keys, count: a.count + b.count };
  }
  return a;
}
