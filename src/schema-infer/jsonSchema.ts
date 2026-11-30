// JSON Schema (draft 7 / 2019-09 / 2020-12, pydantic model_json_schema) → intermediate form
import { fieldIdent, scalar, typeIdent, type InferEnum, type InferField, type InferRecord, type InferSchema, type TypeRef } from './model';

type Node = Record<string, unknown>;

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

export function fromJsonSchema(doc: Node, rootName: string, from: string): InferSchema {
  const records: InferRecord[] = [];
  const enums: InferEnum[] = [];
  const named = new Map<string, string>();
  const defs = { ...asNode(doc['definitions']), ...asNode(doc['$defs']) };

  const refName = (ref: string): string => {
    const hit = /^#\/(?:\$defs|definitions)\/(.+)$/.exec(ref);
    if (!hit) throw new Error(`${from}: only local $ref (#/$defs/..., #/definitions/...) is read, got ${ref}`);
    const key = decodeURIComponent(hit[1]!);
    const known = named.get(key);
    if (known) return known;
    const target = defs[key];
    if (!isNode(target)) throw new Error(`${from}: $ref ${ref} has no definition`);
    const name = typeIdent(String(target['title'] ?? key));
    named.set(key, name);
    declare(target, name);
    return name;
  };

  // a nullable wrapper (anyOf/oneOf with {type: null}, or type: [x, "null"]) → the inner node + nullable
  const unwrap = (node: Node): { node: Node; nullable: boolean } => {
    const choice = (node['anyOf'] ?? node['oneOf']) as unknown;
    if (Array.isArray(choice)) {
      const rest = choice.filter((one) => !(isNode(one) && one['type'] === 'null'));
      if (rest.length === 1 && isNode(rest[0])) return { node: { ...node, anyOf: undefined, oneOf: undefined, ...rest[0] }, nullable: rest.length < choice.length };
      if (rest.length > 1) throw new Error(`${from}: a union of ${rest.length} shapes has no .deuk form; split it into separate fields or records`);
    }
    if (Array.isArray(node['type'])) {
      const types = (node['type'] as unknown[]).filter((one) => one !== 'null');
      if (types.length !== 1) throw new Error(`${from}: type ${JSON.stringify(node['type'])} has no single .deuk type`);
      return { node: { ...node, type: types[0] }, nullable: types.length < (node['type'] as unknown[]).length };
    }
    return { node, nullable: false };
  };

  const typeOf = (raw: Node, owner: string, key: string): { type: TypeRef; nullable: boolean; note?: string } => {
    const { node, nullable } = unwrap(raw);
    if (typeof node['$ref'] === 'string') return { type: { kind: 'ref', name: refName(node['$ref']) }, nullable };
    const allOf = node['allOf'];
    if (Array.isArray(allOf) && allOf.length === 1 && isNode(allOf[0])) return { ...typeOf(allOf[0], owner, key), nullable };
    if (Array.isArray(node['enum'])) {
      const values = node['enum'] as unknown[];
      // dpjson carries enums as integers: string-valued JSON enums stay strings so existing data still reads
      if (values.every((one) => typeof one === 'string')) {
        return { type: scalar('string'), nullable, note: `JSON enum ${values.map((one) => JSON.stringify(one)).join(' | ')} kept as string (dpjson enums are integers)` };
      }
      const name = typeIdent(String(node['title'] ?? `${owner} ${key}`));
      declareEnum(node, name);
      return { type: { kind: 'ref', name }, nullable };
    }
    switch (node['type']) {
      case 'boolean': return { type: scalar('bool'), nullable };
      case 'string':
        if (node['contentEncoding'] === 'base64' || node['format'] === 'binary') return { type: scalar('binary'), nullable };
        return { type: scalar('string'), nullable, ...(node['format'] ? { note: `format ${String(node['format'])} kept as string` } : {}) };
      case 'number': return { type: scalar('double'), nullable };
      case 'integer': {
        const low = num(node['minimum']) ?? num(node['exclusiveMinimum']);
        const high = num(node['maximum']) ?? num(node['exclusiveMaximum']);
        const fits = low !== undefined && high !== undefined && low >= INT32_MIN && high <= INT32_MAX;
        return fits ? { type: scalar('int32'), nullable } : { type: scalar('int64'), nullable, note: 'no int32 bounds given; dpjson writes int64 as a string' };
      }
      case 'array': {
        if (!isNode(node['items'])) throw new Error(`${from}: ${owner}.${key} is an array without one items schema`);
        const item = typeOf(node['items'], owner, `${key} item`);
        return { type: { kind: 'list', of: item.type }, nullable, ...(item.note ? { note: item.note } : {}) };
      }
      case 'object': {
        if (isNode(node['properties']) && Object.keys(node['properties']).length > 0) {
          const name = typeIdent(String(node['title'] ?? `${owner} ${key}`));
          declare(node, name);
          return { type: { kind: 'ref', name }, nullable };
        }
        const extra = node['additionalProperties'];
        if (isNode(extra)) return { type: { kind: 'map', key: scalar('string'), value: typeOf(extra, owner, `${key} value`).type }, nullable };
        throw new Error(`${from}: ${owner}.${key} is an object with neither properties nor a typed additionalProperties`);
      }
      default:
        throw new Error(`${from}: ${owner}.${key} has no type .deuk can carry (${JSON.stringify(node['type'] ?? 'any')})`);
    }
  };

  const declareEnum = (node: Node, name: string): void => {
    if (enums.some((one) => one.name === name)) return;
    const values = node['enum'] as unknown[];
    if (values.every((one) => typeof one === 'number' && Number.isInteger(one))) {
      enums.push({ name, from, members: values.map((one) => ({ name: `V${String(one).replace('-', 'Neg')}`, value: one as number })), note: 'integer enum: member names made up from values' });
      return;
    }
    if (!values.every((one) => typeof one === 'string')) throw new Error(`${from}: enum ${name} mixes value kinds`);
    const members = values.map((one, at) => ({ name: fieldIdent(one as string).name, value: at }));
    const renamed = values.some((one, at) => members[at]!.name !== one);
    enums.push({ name, from, members, ...(renamed ? { note: 'some members renamed to identifiers' } : {}) });
  };

  const declare = (node: Node, name: string): void => {
    if (records.some((one) => one.name === name)) return;
    const properties = asNode(node['properties']);
    const required = new Set(Array.isArray(node['required']) ? node['required'].map(String) : []);
    const fields: InferField[] = [];
    const record: InferRecord = { name, fields, from };
    records.push(record);
    for (const [key, raw] of Object.entries(properties)) {
      if (!isNode(raw)) throw new Error(`${from}: ${name}.${key} is not a schema`);
      const ident = fieldIdent(key);
      const told = typeOf(raw, name, key);
      const note = [ident.note, told.note].filter(Boolean).join('; ');
      fields.push({ name: ident.name, type: told.type, optional: told.nullable || !required.has(key), ...(note ? { note } : {}) });
    }
  };

  const { node: root } = unwrap(doc);
  if (typeof root['$ref'] === 'string') refName(root['$ref']);
  else if (isNode(root['properties'])) declare(root, typeIdent(String(root['title'] ?? rootName)));
  for (const key of Object.keys(defs)) refName(`#/$defs/${encodeURIComponent(key)}`);
  if (records.length === 0 && enums.length === 0) throw new Error(`${from}: no object schema found`);
  return { records, enums };
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function asNode(value: unknown): Node {
  return isNode(value) ? value : {};
}
function num(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}
